import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, withWriter } from '../history.js';
import type { ProjectStore } from '../project-store.js';
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const shortId = (prefix: string, ...args: unknown[]) => prefix + digest(args).slice(0, 16);
export class Vault {
  readonly root: string;
  readonly project: string;
  constructor(
    readonly store: ProjectStore,
    readonly id: string,
  ) {
    if (!/^[\w-]+$/.test(id)) throw Error('工程 ID 无效');
    this.project = store.getProjectDir(id);
    if (!fs.existsSync(path.join(this.project, 'film.html'))) throw Error('工程不存在');
    this.root = path.join(this.project, '.vlogcut', 'intelligence');
    fs.mkdirSync(this.root, { recursive: true });
  }
  file(key: string) {
    if (!/^[\w-]+(?:\/[\w-]+)*$/.test(key)) throw Error('无效的索引键');
    return path.join(this.root, key + '.json');
  }
  get<T>(key: string, fallback: T): T {
    const file = this.file(key);
    if (!fs.existsSync(file)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      throw Error(`数据损坏：${key}，请检查备份或重建可再生缓存`);
    }
  }
  put(key: string, value: unknown) {
    const file = this.file(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    atomicWrite(file, JSON.stringify(value));
  }
  keys(dir: string) {
    const base = path.dirname(this.file(dir + '/index'));
    return fs.existsSync(base)
      ? fs
          .readdirSync(base)
          .filter((f) => /^[\w-]+\.json$/.test(f))
          .map((f) => f.slice(0, -5))
      : [];
  }
  lock<T>(fn: () => Promise<T>) {
    return withWriter(this.root, fn);
  }
  source(rel: string) {
    if (!/^(assets|exports|music|sfx)\/[^\\/]+$/.test(rel)) throw Error('仅支持当前工程内的素材或导出文件');
    const abs = fs.realpathSync(this.store.resolveSafeProjectFile(this.id, rel));
    const diff = path.relative(fs.realpathSync(this.project), abs);
    if (diff.startsWith('..') || path.isAbsolute(diff) || !fs.statSync(abs).isFile()) throw Error('素材不可用');
    return abs;
  }
}
