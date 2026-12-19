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

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('close', () => {
      const err = new Error('CDP WebSocket closed');
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
    });
    ws.addEventListener('error', () => {
      const err = new Error('CDP WebSocket error');
      for (const entry of this.pending.values()) entry.reject(err);
      this.pending.clear();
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

  static async connect(wsUrl: string): Promise<MinimalCdpSession> {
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
    return new MinimalCdpSession(ws);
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
    if (this.cdp) return this.cdp;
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
      this.cdp = await MinimalCdpSession.connect(wsUrl);
      await this.cdp.send('Page.enable');
      await this.cdp.send('Runtime.enable');
      return this.cdp;
    } catch (err) {
      this.dispose();
      throw err;
    }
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
    const hash = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          htmlContent,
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

      // Wait until document readyState === 'complete'
      for (let attempt = 0; attempt < 40; attempt++) {
        const r = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
          expression: 'document.readyState',
          returnByValue: true,
        });
        if (r.result?.value === 'complete') break;
        await new Promise((res) => setTimeout(res, 40));
      }

      const overridesJson = JSON.stringify(opts.overrides ?? []);
      for (let i = 0; i < frameCount; i++) {
        const elapsed = (i / sceneFps) * opts.speed;
        const localT = opts.reverse
          ? Math.max(opts.inPoint, opts.outPoint - elapsed)
          : opts.inPoint + elapsed;
        await cdp.send('Runtime.evaluate', {
          expression: `(() => {
            if (window.film && typeof window.film.frame === 'function') {
              window.film.frame(${localT.toFixed(4)});
            }
            const ovs = ${overridesJson};
            for (const ov of ovs) {
              if (!ov || !ov.at) continue;
              const el = document.querySelector(ov.at);
              if (!el) continue;
              if (ov.text !== undefined) el.textContent = ov.text;
              if (ov.style && typeof ov.style === 'object') {
                for (const [k, v] of Object.entries(ov.style)) {
                  el.style.setProperty(k, String(v));
                }
              }
            }
            return true;
          })()`,
          awaitPromise: false,
        });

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

  private async renderFallbackFrameSequence(
    outDir: string,
    width: number,
    height: number,
    fps: number,
    frameCount: number
  ): Promise<RasterizedSceneSequence> {
    const singlePath = path.join(outDir, 'frame_00001.png');
    await execBinary(getFfmpegPath(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=0x141416@0.85:s=${width}x${height}:d=0.1,format=rgba`,
      '-frames:v',
      '1',
      singlePath,
    ]);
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
