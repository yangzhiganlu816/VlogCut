import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execBinary } from '../ffmpeg.js';

import { AsyncLocalStorage } from 'node:async_hooks';
const context = new AsyncLocalStorage<AbortSignal>();
export const cancellableMedia = <T>(signal: AbortSignal, work: () => Promise<T>) => context.run(signal, work);
const memo = new Map<string, Promise<string>>();
export async function sourceHash(file: string, force = false) {
  const stat = await fs.promises.stat(file, { bigint: true });
  const key = [file, stat.size, stat.ctimeNs, stat.mtimeNs, stat.ino].join('|');
  const old = memo.get(key);
  if (old && !force) return old;
  const value = (async () => {
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file, { signal: context.getStore() })) hash.update(chunk);
    return hash.digest('hex');
  })();
  memo.set(key, value);
  if (memo.size > 2048) memo.delete(memo.keys().next().value!);
  try {
    return await value;
  } catch (e) {
    memo.delete(key);
    throw e;
  }
}
let running = 0,
  renders = 0;
export async function prioritizeRender<T>(task: () => Promise<T>) {
  renders++;
  try {
    return await task();
  } finally {
    renders--;
    drain();
  }
}
function drain() {
  while (queue.length && running < (renders ? 1 : 2)) {
    running++;
    queue.shift()!();
  }
}
const queue: Array<() => void> = [];
// 所有探测、抽帧和音频分析共用两个进程槽位，排队任务直接接手释放的槽位。
export async function runMedia(bin: string, args: string[], consumeStdout?: (b: Buffer) => void) {
  if (running >= (renders ? 1 : 2)) await new Promise<void>((resolve) => queue.push(resolve));
  else running++;
  try {
    const signal = context.getStore();
    signal?.throwIfAborted();
    const result = await execBinary(bin, args, { signal, consumeStdout });
    if (result.code !== 0) throw new Error(`${path.basename(bin)}: ${result.stderr || result.code}`);
    return result;
  } finally {
    running--;
    drain();
  }
}

const pending = new Map<string, Promise<string>>();
export async function cachedFile(
  filePath: string,
  dir: string | undefined,
  ext: string,
  params: unknown,
  generate: (tmp: string, dest: string) => Promise<void>,
  validateCache?: (dest: string) => boolean,
) {
  const file = await fs.promises.realpath(filePath);
  const stat = await fs.promises.stat(file, { bigint: true });
  const key = createHash('sha256')
    .update(JSON.stringify([await sourceHash(file), String(stat.mtimeNs), params, 'v3']))
    .digest('hex');
  const root = dir ?? path.join(os.tmpdir(), 'vlogcut-perception');
  const dest = path.join(root, `${key}.${ext}`);
  const existing = pending.get(dest);
  if (existing) return existing;
  if (fs.statSync(dest, { throwIfNoEntry: false })?.size) {
    const fd = fs.openSync(dest, 'r');
    const header = Buffer.alloc(4),
      footer = Buffer.alloc(8);
    try {
      fs.readSync(fd, header, 0, 4, 0);
      fs.readSync(fd, footer, 0, 8, Math.max(0, fs.fstatSync(fd).size - 8));
    } finally {
      fs.closeSync(fd);
    }
    const complete =
      ext === 'jpg'
        ? footer.readUInt16BE(6) === 0xffd9
        : ext === 'png'
          ? footer.toString('ascii', 0, 4) === 'IEND'
          : ext === 'mp4'
            ? fs.statSync(dest).size > 128
            : fs.statSync(dest).size > 44;
    const validHeader =
      ext === 'mp4'
        ? fs.statSync(dest).size > 128
        : header.toString('hex').startsWith(ext === 'jpg' ? 'ffd8ff' : ext === 'png' ? '89504e47' : '52494646');
    if (complete && validHeader && (!validateCache || validateCache(dest))) {
      return dest;
    }
  }
  const work = (async () => {
    await fs.promises.mkdir(root, { recursive: true });
    const tmp = path.join(root, `${key}.${randomUUID()}.${ext}`);
    try {
      await generate(tmp, dest);
      if (!fs.statSync(tmp, { throwIfNoEntry: false })?.size) throw new Error('素材未在指定位置产生有效输出');
      const after = await fs.promises.stat(file, { bigint: true });
      if (after.ctimeNs !== stat.ctimeNs || after.mtimeNs !== stat.mtimeNs || after.size !== stat.size)
        throw new Error('素材在处理时已变更，请重试');
      await fs.promises.rename(tmp, dest);
      return dest;
    } finally {
      await fs.promises.rm(tmp, { force: true });
    }
  })();
  pending.set(dest, work);
  try {
    return await work;
  } finally {
    pending.delete(dest);
  }
}
