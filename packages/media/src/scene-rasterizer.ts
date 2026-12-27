import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ClipOverride } from '@vlogcut/core';
import { execBinary, getFfmpegPath } from './ffmpeg.js';

export interface RasterizeSceneOptions {
  htmlPath: string;
  cacheRootDir: string;
  width: number;
  height: number;
  logicalWidth?: number;
  logicalHeight?: number;
  fps: number;
  inPoint: number;
  outPoint: number;
  speed: number;
  reverse?: boolean;
  overrides?: ClipOverride[];
}

export interface RasterizedSceneSequence {
  framePattern: string;
  fps: number;
  frameCount: number;
  usedBrowser: boolean;
}

function findLocalChromiumBinary(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitForDebuggerWsUrl(port: number, timeoutMs = 8000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) ?? list[0];
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for headless Chromium CDP on port ${port}`);
}

class MinimalCdpSession {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  get isOpen(): boolean {
    return this.ws.readyState === 1;
  }

  private constructor(ws: WebSocket, onDisconnect?: () => void) {
    this.ws = ws;
    ws.addEventListener('close', () => {
      const err = new Error('CDP WebSocket closed');
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
      onDisconnect?.();
    });
    ws.addEventListener('error', () => {
      const err = new Error('CDP WebSocket error');
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
      onDisconnect?.();
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (msg.id && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
          else entry.resolve(msg.result);
        }
      } catch {
        // ignore malformed event
      }
    });
  }

  static async connect(wsUrl: string, onDisconnect?: () => void): Promise<MinimalCdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 5000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP WebSocket connect error'));
      });
    });
    return new MinimalCdpSession(ws, onDisconnect);
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30000
  ): Promise<T> {
    if (this.ws.readyState !== 1) {
      return Promise.reject(new Error(`CDP WebSocket is not open (${method})`));
    }
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout waiting for ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v: unknown) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e: Error) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

export interface SceneContractReport {
  valid: boolean;
  hasViewport: boolean;
  hasWindowFilmFrame: boolean;
  hasAsyncReady: boolean;
  editableSelectors: string[];
  warnings: string[];
}

function hasTopLevelFilmFrame(htmlContent: string): boolean {
  const scripts: string[] = [];
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = scriptRe.exec(htmlContent)) !== null) {
    scripts.push(sm[1]);
  }
  const blocks = scripts.length > 0 ? scripts : [htmlContent];

  const filmAssignRe = /(?:^|[^\w$.])(?:window\.)?film\.frame\s*=(?!=)/;
  const filmObjStartRe = /(?:^|[^\w$.])(?:(?:window\.)?film\s*=\s*\{|Object\.assign\s*\(\s*(?:window\.)?film\s*,\s*\{)/g;
  const topLevelFrameRe =
    /(?:^|[{,;])\s*(?:async\s+)?frame\s*(?:\(|:\s*(?:async\s+)?(?:function\b|\(|(?!(?:null|undefined|true|false|NaN|Infinity)\b)[a-zA-Z_$][\w$]*))/m;

  for (const raw of blocks) {
    // Strip strings & comments into whitespace/empty placeholders to check direct assignment reliably
    let cleaned = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      const next = raw[i + 1];
      if (ch === '/' && next === '/') {
        i += 2;
        while (i < raw.length && raw[i] !== '\n') i++;
        cleaned += '\n';
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
        i++;
        cleaned += ' ';
        continue;
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        const quote = ch;
        i++;
        while (i < raw.length) {
          if (raw[i] === '\\') {
            i += 2;
            continue;
          }
          if (raw[i] === quote) break;
          i++;
        }
        cleaned += quote + quote;
        continue;
      }
      cleaned += ch;
    }

    if (filmAssignRe.test(cleaned)) {
      return true;
    }

    filmObjStartRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = filmObjStartRe.exec(cleaned)) !== null) {
      const openIdx = cleaned.indexOf('{', m.index);
      if (openIdx < 0) continue;
      let depth = 0;
      let topLevelBody = '';
      for (let i = openIdx; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (ch === '{') {
          if (depth === 0) topLevelBody += '{';
          else if (depth === 1) topLevelBody += '{}';
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            topLevelBody += '}';
            break;
          }
        } else if (depth === 1) {
          topLevelBody += ch;
        }
      }
      if (topLevelFrameRe.test(topLevelBody)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 校验 OpenFilm 风格 HTML 动态场景契约（无需启动浏览器）。
 */
export function inspectSceneContract(htmlContent: string): SceneContractReport {
  const warnings: string[] = [];
  const viewportTag = /<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i.exec(htmlContent)?.[0] ?? '';
  const viewportContent = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(viewportTag)?.[1] ?? '';
  const hasViewport =
    /\bwidth\s*=\s*(?:\d+|device-width)\b/i.test(viewportContent) &&
    /\bheight\s*=\s*\d+/i.test(viewportContent);
  const hasWindowFilmFrame = hasTopLevelFilmFrame(htmlContent);
  const hasAsyncReady = /window\.film\.ready|fonts\.ready|ready\s*:\s*/.test(htmlContent);

  if (!hasViewport) {
    warnings.push('缺少 <meta name="viewport" content="width=..., height=..."> 画幅声明。');
  }
  if (!hasWindowFilmFrame) {
    warnings.push('未检测到 window.film.frame(t) 确定性渲染入口，无法可靠逐帧渲染与预览。');
  }
  if (/\brequestAnimationFrame\s*\(/.test(htmlContent)) {
    warnings.push('检测到 requestAnimationFrame：逐帧渲染时画面应由 frame(t) 确定性驱动，而非自由动画循环。');
  }
  if (/\bDate\.now\s*\(|\bnew\s+Date\s*\(/.test(htmlContent)) {
    warnings.push('检测到 Date.now()/new Date()：可能导致同一时间戳 t 渲染结果不一致。');
  }
  if (/\bMath\.random\s*\(/.test(htmlContent)) {
    warnings.push('检测到 Math.random()：建议改用基于种子的伪随机函数以保证逐帧确定性。');
  }

  const editableSelectors = new Set<string>();
  const idRe = /\bid\s*=\s*["']([a-zA-Z0-9_-]+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = idRe.exec(htmlContent)) !== null) editableSelectors.add(`#${m[1]}`);
  const keyRe = /\bdata-edit-key\s*=\s*["']([a-zA-Z0-9_.:-]+)["']/g;
  while ((m = keyRe.exec(htmlContent)) !== null) editableSelectors.add(`[data-edit-key="${m[1]}"]`);

  return {
    valid: hasWindowFilmFrame && hasViewport,
    hasViewport,
    hasWindowFilmFrame,
    hasAsyncReady,
    editableSelectors: [...editableSelectors].slice(0, 60),
    warnings,
  };
}

function buildRestoreOverridesScript(): string {
  return `if (Array.isArray(window.__vlogcutOverrideUndo) && window.__vlogcutOverrideUndo.length > 0) {
              for (let __i = window.__vlogcutOverrideUndo.length - 1; __i >= 0; __i--) {
                try {
                  window.__vlogcutOverrideUndo[__i]();
                } catch {}
              }
              window.__vlogcutOverrideUndo = [];
            }`;
}

function buildOverridesScript(overridesJson: string, currentTimeSec?: number): string {
  const timeExpr =
    typeof currentTimeSec === 'number' && Number.isFinite(currentTimeSec)
      ? currentTimeSec.toFixed(4)
      : 'null';
  return `const ovs = ${overridesJson};
            const __curT = ${timeExpr};
            const __undo = (window.__vlogcutOverrideUndo = Array.isArray(window.__vlogcutOverrideUndo) ? window.__vlogcutOverrideUndo : []);
            const __saveAttr = (el, k) => {
              const had = el.hasAttribute(k);
              const prev = had ? el.getAttribute(k) : null;
              __undo.push(() => {
                if (had) el.setAttribute(k, prev ?? '');
                else el.removeAttribute(k);
              });
            };
            const __saveStyle = (el, prop) => {
              const prevVal = el.style.getPropertyValue(prop);
              const prevPri = el.style.getPropertyPriority(prop);
              __undo.push(() => {
                if (prevVal) el.style.setProperty(prop, prevVal, prevPri);
                else el.style.removeProperty(prop);
              });
            };
            for (const ov of ovs) {
              if (!ov || !ov.at) continue;
              if (Array.isArray(ov.t) && ov.t.length === 2 && typeof __curT === 'number') {
                const __t0 = Number(ov.t[0]);
                const __t1 = Number(ov.t[1]);
                if (Number.isFinite(__t0) && Number.isFinite(__t1) && (__curT < __t0 || __curT > __t1)) continue;
              }
              let el = null;
              try {
                el = document.querySelector(ov.at);
              } catch {
                continue;
              }
              if (!el) continue;
              if (ov.text !== undefined) {
                if ('innerHTML' in el) {
                  const prevHtml = el.innerHTML;
                  __undo.push(() => { el.innerHTML = prevHtml; });
                } else {
                  const prevText = el.textContent;
                  __undo.push(() => { el.textContent = prevText; });
                }
                el.textContent = String(ov.text);
              }
              if (ov.hidden === true) {
                __saveAttr(el, 'hidden');
                el.setAttribute('hidden', '');
              }
              if (ov.hidden === false || ov.visible === true) {
                __saveAttr(el, 'hidden');
                el.removeAttribute('hidden');
              }
              if (ov.visible === false) {
                __saveStyle(el, 'visibility');
                el.style.setProperty('visibility', 'hidden');
              }
              if (ov.visible === true) {
                __saveStyle(el, 'visibility');
                el.style.setProperty('visibility', 'visible');
              }
              if (ov.transform !== undefined) {
                __saveStyle(el, 'transform');
                el.style.setProperty('transform', String(ov.transform));
              }
              if (Array.isArray(ov.classAdd)) {
                for (const rawC of ov.classAdd) {
                  const c = String(rawC);
                  const had = el.classList.contains(c);
                  __undo.push(() => { if (!had) el.classList.remove(c); });
                  el.classList.add(c);
                }
              }
              if (Array.isArray(ov.classRemove)) {
                for (const rawC of ov.classRemove) {
                  const c = String(rawC);
                  const had = el.classList.contains(c);
                  __undo.push(() => { if (had) el.classList.add(c); });
                  el.classList.remove(c);
                }
              }
              if (ov.attrs && typeof ov.attrs === 'object') {
                for (const [k, v] of Object.entries(ov.attrs)) {
                  __saveAttr(el, k);
                  if (v === null || v === false) el.removeAttribute(k);
                  else if (v === true) el.setAttribute(k, '');
                  else el.setAttribute(k, String(v));
                }
              }
              if (ov.style && typeof ov.style === 'object') {
                for (const [k, v] of Object.entries(ov.style)) {
                  const prop = k.startsWith('--') ? k : k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
                  __saveStyle(el, prop);
                  el.style.setProperty(prop, String(v));
                }
              }
            }`;
}

/**
 * 收集 HTML 场景内引用的本地相对资源哈希（CSS/JS/图片/字体/视频，含 @import 与一层 CSS url()），
 * 确保修改、新增或删除场景外部依赖后立即失效预览/光栅化缓存与审片证据。
 */
export function collectSceneResourceHashes(
  htmlPath: string,
  htmlContent: string,
  projectRoot?: string,
): Record<string, string> {
  const htmlAbs = path.resolve(htmlPath);
  const baseDir = path.dirname(htmlAbs);
  const allowedRoot = path.resolve(projectRoot ?? path.dirname(baseDir));
  const result: Record<string, string> = {};
  const visitedCss = new Set<string>();

  const extractRefs = (text: string): string[] => {
    const found: string[] = [];
    const attrRe = /\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi;
    const cssUrlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
    const importRe = /@import\s+(?:url\(\s*)?["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    for (const re of [attrRe, cssUrlRe, importRe]) {
      while ((m = re.exec(text)) !== null) {
        const raw = m[1].trim().split(/[?#]/)[0];
        if (!raw || /^(?:https?:|data:|blob:|file:|javascript:|about:|\/\/)/i.test(raw)) continue;
        found.push(raw);
      }
    }
    return found;
  };

  const scanFile = (fromDir: string, rel: string, keyPrefix = '') => {
    const abs = path.resolve(fromDir, rel);
    const diff = path.relative(allowedRoot, abs);
    if (!diff || diff === '..' || diff.startsWith(`..${path.sep}`) || path.isAbsolute(diff)) return;
    const key = keyPrefix ? `${keyPrefix}->${rel}` : rel;
    if (Object.hasOwn(result, key)) return;
    try {
      const st = fs.statSync(abs, { throwIfNoEntry: false });
      if (!st?.isFile()) {
        result[key] = 'MISSING';
        return;
      }
      const buf = fs.readFileSync(abs);
      result[key] = crypto.createHash('sha256').update(buf).digest('hex');
      if (abs.toLowerCase().endsWith('.css') && !visitedCss.has(abs)) {
        visitedCss.add(abs);
        for (const sub of extractRefs(buf.toString('utf8'))) {
          scanFile(path.dirname(abs), sub, key);
        }
      }
    } catch {
      result[key] = 'UNREADABLE';
    }
  };

  for (const rel of extractRefs(htmlContent).sort()) {
    scanFile(baseDir, rel);
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

export class HeadlessSceneRenderer {
  private browserPath: string | null;
  private proc: ChildProcess | null = null;
  private userDataDir: string | null = null;
  private cdp: MinimalCdpSession | null = null;

  constructor() {
    this.browserPath = process.env.VLOGCUT_NO_BROWSER === '1' ? null : findLocalChromiumBinary();
  }

  get available(): boolean {
    return Boolean(this.browserPath) && typeof globalThis.WebSocket !== 'undefined';
  }

  private async ensureStarted(): Promise<MinimalCdpSession> {
    if (this.cdp && this.cdp.isOpen) return this.cdp;
    if (this.cdp || this.proc || this.userDataDir) {
      this.dispose();
    }
    if (!this.browserPath) throw new Error('No Chromium browser available');

    const port = await getFreePort();
    this.userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-scene-cdp-'));
    this.proc = spawn(
      this.browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--mute-audio',
        '--no-first-run',
        '--no-default-browser-check',
        '--allow-file-access-from-files',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${this.userDataDir}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    try {
      const wsUrl = await waitForDebuggerWsUrl(port);
      this.cdp = await MinimalCdpSession.connect(wsUrl, () => {
        this.cdp = null;
      });
      await this.cdp.send('Page.enable');
      await this.cdp.send('Runtime.enable');
      return this.cdp;
    } catch (err) {
      this.dispose();
      throw err;
    }
  }

  private async waitForPageReady(cdp: MinimalCdpSession): Promise<void> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const r = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
        expression: 'document.readyState',
        returnByValue: true,
      });
      if (r.result?.value === 'complete') break;
      await new Promise((res) => setTimeout(res, 40));
    }
    await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        if (document.fonts && document.fonts.ready) {
          await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]);
        }
        if (window.film && window.film.ready && typeof window.film.ready.then === 'function') {
          await Promise.race([window.film.ready, new Promise(r => setTimeout(r, 5000))]);
        }
        const imgs = [...document.querySelectorAll('img')];
        await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => {
          img.addEventListener('load', r, { once: true });
          img.addEventListener('error', r, { once: true });
          setTimeout(r, 3000);
        })));
        const videos = [...document.querySelectorAll('video')];
        await Promise.all(videos.map(v => v.readyState >= 1 ? Promise.resolve() : new Promise(r => {
          v.addEventListener('loadedmetadata', r, { once: true });
          v.addEventListener('error', r, { once: true });
          setTimeout(r, 2000);
        })));
        return true;
      })()`,
      awaitPromise: true,
    });
  }

  private async evaluateFrameAtTime(
    cdp: MinimalCdpSession,
    timeSec: number,
    overridesJson: string
  ): Promise<void> {
    const restoreOverridesJs = buildRestoreOverridesScript();
    const applyOverridesJs = buildOverridesScript(overridesJson, timeSec);
    await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        ${restoreOverridesJs}
        if (window.film && typeof window.film.frame === 'function') {
          await window.film.frame(${timeSec.toFixed(4)});
        }
        const videos = [...document.querySelectorAll('video')];
        await Promise.all(videos.map(v => {
          const target = Math.max(0, Math.min(Number.isFinite(v.duration) ? v.duration : ${timeSec.toFixed(4)}, ${timeSec.toFixed(4)}));
          if (Math.abs((v.currentTime || 0) - target) < 0.015) return Promise.resolve();
          return new Promise(r => {
            v.addEventListener('seeked', r, { once: true });
            try { v.currentTime = target; } catch { r(); }
            setTimeout(r, 1500);
          });
        }));
        ${applyOverridesJs}
        return true;
      })()`,
      awaitPromise: true,
    });
  }

  async rasterize(opts: RasterizeSceneOptions): Promise<RasterizedSceneSequence> {
    const evenW = Math.max(2, opts.width % 2 === 0 ? opts.width : opts.width + 1);
    const evenH = Math.max(2, opts.height % 2 === 0 ? opts.height : opts.height + 1);
    const logW = Math.max(2, Math.round(opts.logicalWidth ?? evenW));
    const logH = Math.max(2, Math.round(opts.logicalHeight ?? evenH));
    const dpr = Number(Math.max(0.25, Math.min(3, evenW / logW)).toFixed(3));
    const sceneFps = Math.max(12, Math.min(30, Math.round(opts.fps || 30)));
    const clipDuration = Math.max(0.1, (opts.outPoint - opts.inPoint) / Math.max(0.1, opts.speed));
    const frameCount = Math.max(1, Math.ceil(clipDuration * sceneFps));

    const htmlContent = fs.readFileSync(opts.htmlPath, 'utf8');
    const resourceHashes = collectSceneResourceHashes(opts.htmlPath, htmlContent);
    const hash = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          htmlContent,
          resourceHashes,
          backend: this.available ? 'legacy-cdp' : 'ffmpeg-fallback',
          evenW,
          evenH,
          logW,
          logH,
          sceneFps,
          inPoint: Number(opts.inPoint.toFixed(3)),
          outPoint: Number(opts.outPoint.toFixed(3)),
          speed: Number(opts.speed.toFixed(3)),
          reverse: Boolean(opts.reverse),
          overrides: opts.overrides ?? [],
        })
      )
      .digest('hex')
      .slice(0, 16);

    const outDir = path.join(opts.cacheRootDir, 'scenes', hash);
    const doneMarker = path.join(outDir, '.done');
    const framePattern = path.join(outDir, 'frame_%05d.png');

    if (fs.existsSync(doneMarker) && fs.existsSync(path.join(outDir, 'frame_00001.png'))) {
      return { framePattern, fps: sceneFps, frameCount, usedBrowser: this.available };
    }

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    if (!this.available) {
      return this.renderFallbackFrameSequence(outDir, evenW, evenH, sceneFps, frameCount);
    }

    try {
      const cdp = await this.ensureStarted();
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: logW,
        height: logH,
        deviceScaleFactor: dpr,
        mobile: false,
      });
      await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });

      const fileUrl = pathToFileURL(path.resolve(opts.htmlPath)).href;
      await cdp.send('Page.navigate', { url: fileUrl });
      await this.waitForPageReady(cdp);

      const overridesJson = JSON.stringify(opts.overrides ?? []);
      for (let i = 0; i < frameCount; i++) {
        const elapsed = (i / sceneFps) * opts.speed;
        const localT = opts.reverse
          ? Math.max(opts.inPoint, opts.outPoint - elapsed)
          : opts.inPoint + elapsed;
        await this.evaluateFrameAtTime(cdp, localT, overridesJson);

        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
        }, 30000);
        const frameFile = path.join(outDir, `frame_${String(i + 1).padStart(5, '0')}.png`);
        fs.writeFileSync(frameFile, Buffer.from(shot.data, 'base64'));
      }

      fs.writeFileSync(doneMarker, String(frameCount), 'utf8');
      return { framePattern, fps: sceneFps, frameCount, usedBrowser: true };
    } catch (err) {
      console.warn(
        `[scene-rasterizer] CDP rasterization failed for ${path.basename(opts.htmlPath)}; using fallback frame:`,
        err instanceof Error ? err.message : String(err)
      );
      return this.renderFallbackFrameSequence(outDir, evenW, evenH, sceneFps, frameCount);
    }
  }

  /**
   * 低成本单帧预览（供 Storyboard 与局部检查使用，不把整段动画提前拍平为 MP4）。
   */
  async rasterizeFrame(opts: {
    htmlPath: string;
    outputPath: string;
    timeSec: number;
    width: number;
    height: number;
    overrides?: ClipOverride[];
  }): Promise<{ outputPath: string; usedBrowser: boolean; timeSec: number }> {
    if (!fs.existsSync(opts.htmlPath)) {
      throw new Error(`Scene HTML file does not exist: ${opts.htmlPath}`);
    }
    const evenW = Math.max(2, opts.width % 2 === 0 ? opts.width : opts.width + 1);
    const evenH = Math.max(2, opts.height % 2 === 0 ? opts.height : opts.height + 1);
    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    if (!this.available) {
      return this.renderFallbackSingleFrame(opts.outputPath, evenW, evenH, opts.timeSec);
    }
    try {
      const cdp = await this.ensureStarted();
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: evenW,
        height: evenH,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });
      await cdp.send('Page.navigate', { url: pathToFileURL(path.resolve(opts.htmlPath)).href });
      await this.waitForPageReady(cdp);
      await this.evaluateFrameAtTime(cdp, opts.timeSec, JSON.stringify(opts.overrides ?? []));
      const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, 30000);
      fs.writeFileSync(opts.outputPath, Buffer.from(shot.data, 'base64'));
      return { outputPath: opts.outputPath, usedBrowser: true, timeSec: opts.timeSec };
    } catch (err) {
      console.warn(
        `[scene-rasterizer] CDP single-frame rasterization failed for ${path.basename(opts.htmlPath)}; using fallback frame:`,
        err instanceof Error ? err.message : String(err)
      );
      return this.renderFallbackSingleFrame(opts.outputPath, evenW, evenH, opts.timeSec);
    }
  }

  private async renderFallbackSingleFrame(
    outputPath: string,
    width: number,
    height: number,
    timeSec: number
  ): Promise<{ outputPath: string; usedBrowser: boolean; timeSec: number }> {
    const res = await execBinary(getFfmpegPath(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=0x141416@0.9:s=${width}x${height}:d=0.1,format=rgba`,
      '-frames:v',
      '1',
      outputPath,
    ]);
    if (res.code !== 0) {
      throw new Error(`FFmpeg single-frame fallback failed (exit ${res.code}): ${res.stderr.slice(0, 300)}`);
    }
    return { outputPath, usedBrowser: false, timeSec };
  }

  private async renderFallbackFrameSequence(
    outDir: string,
    width: number,
    height: number,
    fps: number,
    frameCount: number
  ): Promise<RasterizedSceneSequence> {
    const singlePath = path.join(outDir, 'frame_00001.png');
    const res = await execBinary(getFfmpegPath(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=0x141416@0.85:s=${width}x${height}:d=0.1,format=rgba`,
      '-frames:v',
      '1',
      singlePath,
    ]);
    if (res.code !== 0) {
      throw new Error(`FFmpeg scene fallback failed (exit ${res.code}): ${res.stderr.slice(0, 300)}`);
    }
    const buf = fs.readFileSync(singlePath);
    for (let i = 2; i <= frameCount; i++) {
      fs.writeFileSync(path.join(outDir, `frame_${String(i).padStart(5, '0')}.png`), buf);
    }
    fs.writeFileSync(path.join(outDir, '.done'), String(frameCount), 'utf8');
    return {
      framePattern: path.join(outDir, 'frame_%05d.png'),
      fps,
      frameCount,
      usedBrowser: false,
    };
  }

  dispose(): void {
    if (this.cdp) {
      this.cdp.close();
      this.cdp = null;
    }
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    if (this.userDataDir) {
      try {
        fs.rmSync(this.userDataDir, { recursive: true, force: true });
      } catch {
        // ignore Windows delayed file unlock
      }
      this.userDataDir = null;
    }
  }
}
