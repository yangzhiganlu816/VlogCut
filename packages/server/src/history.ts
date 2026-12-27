import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseFilmHtml } from '@vlogcut/core';

import { revisionOf } from '@vlogcut/core/token-optimizer';
export { revisionOf };
const filename = /^\d{13}-[0-9a-f-]{36}\.json$/;
const historyDir = (film: string) => path.join(path.dirname(film), '.vlogcut', 'history');

const WINDOWS_RETRY_BUF = new Int32Array(new SharedArrayBuffer(4));

export function renameWithRetry(src: string, dest: string, attempts = 5): void {
  for (let i = 0; i < attempts; i++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code !== 'EPERM' && code !== 'EBUSY') || i === attempts - 1) throw err;
      Atomics.wait(WINDOWS_RETRY_BUF, 0, 0, 25 * (i + 1));
    }
  }
}

export function atomicWrite(file: string, contents: string) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, contents, { flag: 'wx', flush: true });
    renameWithRetry(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function entries(film: string) {
  const dir = historyDir(film);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => filename.test(n)).sort().reverse() : [];
}

export function versionInfo(film: string, id: string) {
  if (!filename.test(id)) throw new Error('版本编号无效');
  const { html, revision, summary } = JSON.parse(fs.readFileSync(path.join(historyDir(film), id), 'utf8'));
  if (typeof html !== 'string' || revisionOf(html) !== revision) throw new Error('版本校验失败');
  return { id, time: Number(id.slice(0, 13)), summary: String(summary), revision, html };
}

export function history(film: string) {
  return entries(film).flatMap(id => {
    try { const { html, ...info } = versionInfo(film, id); return [info]; }
    catch { return []; }
  });
}

export function mirror(film: string, html: string) {
  const dir = historyDir(film);
  fs.mkdirSync(dir, { recursive: true });
  atomicWrite(path.join(dir, 'latest.json'), JSON.stringify({html, revision: revisionOf(html)}));
}

export function checkpoint(film: string, html: string, summary: string) {
  const dir = historyDir(film);
  fs.mkdirSync(dir, { recursive: true });
  const old = entries(film);
  const time = Math.max(Date.now(), Number(old[0]?.slice(0, 13) || 0) + 1);
  const file = path.join(dir, `${time}-${randomUUID()}.json`);
  atomicWrite(file, JSON.stringify({ html, revision: revisionOf(html), summary: summary.slice(0, 120) }));
  for (const stale of old.slice(49)) fs.unlinkSync(path.join(dir, stale));
}

// 仅在进程首次打开工程库时恢复明显截断的文档，不在文件监视回调中抢写外部编辑。
export function recover(film: string): boolean {
  if (!fs.existsSync(historyDir(film))) return false;
  const current = fs.existsSync(film) ? fs.readFileSync(film, 'utf8') : '';
  if (current.trim() && (!/<html\b/i.test(current) || /<\/html\s*>/i.test(current))) return false;
  const latest = path.join(historyDir(film), 'latest.json');
  for (const id of ['latest', ...entries(film)]) {
    let html: string;
    try {
      if (id === 'latest') {
        const saved = JSON.parse(fs.readFileSync(latest, 'utf8'));
        if (revisionOf(saved.html) !== saved.revision) continue;
        html = saved.html;
      } else html = versionInfo(film, id).html;
      if (!/<\/html\s*>/i.test(html)) continue;
      parseFilmHtml(html);
    } catch { continue; }
    if (current) atomicWrite(path.join(historyDir(film), `${randomUUID()}.damaged`), current);
    atomicWrite(film, html);
    return true;
  }
  return false;
}

// CLI、MCP 和桌面服务可能是三个进程；进程内 Promise 队列不能独自保护同一份工程。
export async function withWriter<T>(folder: string, fn: () => Promise<T>): Promise<T> {
  const lock = path.join(folder, 'writer.lock');
  const deadline = Date.now() + 12000;
  while (true) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (Date.now() > deadline) throw new Error('工程正在被其他进程写入，请稍后重试');
      try {
        const pid = Number(fs.readFileSync(lock, 'utf8'));
        if (Number.isSafeInteger(pid) && pid > 0) {
          try { process.kill(pid, 0); }
          catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ESRCH' && fs.readFileSync(lock, 'utf8') === String(pid)) fs.unlinkSync(lock);
          }
        }
      } catch { /* 写入者刚释放锁，下一轮重试 */ }
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }
  try { return await fn(); }
  finally { fs.unlinkSync(lock); }
}
