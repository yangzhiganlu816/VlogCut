import fs from 'node:fs';
import path from 'node:path';
import {
  rankTakes,
  type ActionTriplet,
  type ShotRecord,
  type Segment,
  type VisionAnalysisResult,
} from '@vlogcut/core/intelligence';
import {
  cancellableMedia,
  detectScenesAndSilence,
  measureSource,
  mediaFilters,
  probeMediaMetadata,
  sourceHash,
  technicalReport,
  type MediaMetadata,
  type Measurements,
} from '@vlogcut/media';
import { Vault, digest, shortId } from './vault.js';
export const version = 'shots-4';
export interface Asset {
  assetId: string;
  sourceHash: string;
  sourcePath: string;
  aliases: string[];
  durationMs: number;
  key: string;
  meta: MediaMetadata;
  shotCount: number;
  lufs?: number;
  truePeakDb?: number;
}
interface Manifest {
  assets: Asset[];
  threshold: number;
  revision: string;
  version: string;
}
export interface Job {
  state: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
  pid: number;
  completed: number;
  total: number;
  analyzed: number;
  reused: number;
  errors: string[];
  threshold: number;
  started: number;
  elapsedMs: number;
  stage: string;
}
export const manifest = (v: Vault) =>
  v.get<Manifest>('manifest', { assets: [], threshold: 0.3, revision: 'empty', version });
const jobs = new Map<string, AbortController>();
export function status(v: Vault) {
  const job = v.get<Job | null>('jobs/index', null);
  if (!job) return { state: 'idle', completed: 0, total: 0 };
  if (job.state === 'running' && !jobs.has(v.root)) {
    try {
      process.kill(job.pid, 0);
      if (job.pid === process.pid) job.state = 'paused';
    } catch {
      job.state = 'paused';
    }
  }
  return job;
}
export const transcripts = (v: Vault, assetId: string) => v.get<Segment[]>('transcripts/' + assetId, []);
const cachedRows = new Map<string, { rev: string; rows: ShotRecord[] }>();
export function readShots(v: Vault) {
  const rev = libraryRevision(v),
    last = cachedRows.get(v.root);
  if (last?.rev === rev) return last.rows;
  const m = manifest(v);
  const flags = v.get<Record<string, { favorite?: boolean; protected?: boolean; excluded?: boolean }>>(
    'flags',
    {},
  );
  const semantic = v.get<Record<string, string>>('semantic-index', {});
  const triplets = v.get<Record<string, ActionTriplet[]>>('action-triplets', {});
  const rows = m.assets.flatMap((a) => {
    const lines = transcripts(v, a.assetId);
    const shots = v.get<ShotRecord[]>('shots/' + a.key, []);
    if (shots.length !== a.shotCount) throw Error('镜头缓存不完整，请重新索引');
    return shots.map((s) => {
      const sem = semantic[s.shotId]
        ? v.get<VisionAnalysisResult | null>('semantics/' + semantic[s.shotId], null)
        : null;
      const marks = flags[s.shotId];
      const shotTriplets = triplets[s.shotId] ?? sem?.actionTriplets;
      return {
        ...s,
        ...sem,
        ...marks,
        ...(shotTriplets?.length ? { actionTriplets: shotTriplets } : {}),
        sourcePath: a.sourcePath,
        audioFeatures: {
          ...s.audioFeatures,
          ...(a.shotCount === 1 ? { lufs: a.lufs, truePeakDb: a.truePeakDb } : {}),
        },
        status: sem ? (sem.uncertain ? 'review' : 'confirmed') : s.kind === 'audio' ? 'audio' : 'pending',
        userPreferenceScore: marks?.favorite ? 1 : undefined,
        transcriptRefs: lines.filter((l) => l.startMs < s.endMs && l.endMs > s.startMs).map((l) => l.segmentId),
      };
    });
  });
  const ranked = rankTakes(rows);
  cachedRows.set(v.root, { rev, rows: ranked });
  if (cachedRows.size > 4) cachedRows.delete(cachedRows.keys().next().value!);
  return ranked;
}
export async function currentSource(v: Vault, a: Pick<ShotRecord, 'sourcePath' | 'sourceHash'>) {
  const file = v.source(a.sourcePath);
  if ((await sourceHash(file)) !== a.sourceHash) throw Error('源素材已替换，请重新索引');
  return file;
}
function cached<T>(v: Vault, key: string): T | undefined {
  try {
    const data = v.get<{ hash: string; data: T } | null>(key, null);
    if (data && data.hash === digest(data.data)) return data.data;
  } catch {
    /* 可重建的 FFmpeg 分析缓存 */
  }
  return undefined;
}
function storeCache(v: Vault, key: string, data: unknown) {
  v.put(key, { hash: digest(data), data });
}
async function analyze(v: Vault, rel: string, threshold: number, job: Job, signal: AbortSignal) {
  const file = v.source(rel),
    hash = await sourceHash(file),
    assetId = 'a' + hash.slice(0, 16),
    key = shortId('k', hash, threshold, version);
  const old = cached<Asset>(v, 'assets/' + key);
  if (old) {
    try {
      const shots = v.get<ShotRecord[]>('shots/' + key, []);
      if (
        shots.length === old.shotCount &&
        shots.every((s) => s.sourceHash === hash) &&
        digest(shots) === v.get('checks/' + key, '')
      ) {
        job.reused++;
        return { ...old, sourcePath: rel, aliases: [] };
      }
    } catch {
      /* 损坏分片由测量数据重建 */
    }
  }
  const metaKey = 'metadata/' + assetId,
    measureKey = 'fingerprints/' + assetId + '-v4',
    sceneKey = 'scenes/' + key;
  let meta = cached<MediaMetadata>(v, metaKey);
  if (!meta) {
    meta = await probeMediaMetadata(file);
    meta.filePath = rel;
    storeCache(v, metaKey, meta);
  }
  signal.throwIfAborted();
  const durationMs = meta.image ? 5000 : Math.round(meta.duration * 1000);
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw Error('素材没有有效时长');
  const filters = await mediaFilters();
  let cuts = cached<number[]>(v, sceneKey);
  if (!cuts) {
    cuts =
      meta.hasVideo && !meta.image && filters.includes('select') && filters.includes('showinfo')
        ? (await detectScenesAndSilence(file, { threshold }, { ...meta, hasAudio: false })).sceneCuts
        : [];
    storeCache(v, sceneKey, cuts);
  }
  let measured = cached<Measurements>(v, measureKey);
  if (!measured) {
    measured = await measureSource(file, meta);
    storeCache(v, measureKey, measured);
    job.analyzed++;
  } else job.reused++;
  const boundaries = [
    0,
    ...new Set(cuts.map((s) => Math.round(1000 * s)).filter((t) => t > 0 && t < durationMs)),
    durationMs,
  ].sort((a, b) => a - b);
  const shots: ShotRecord[] = boundaries.slice(1).map((endMs, i) => {
    const startMs = boundaries[i];
    const report = technicalReport(measured!, startMs, endMs, meta!.hasAudio);
    if (!filters.includes('select') || !filters.includes('showinfo'))
      report.quality.flags.push('切镜滤镜缺失，按文件分段');
    if (meta!.hasAudio && !filters.includes('ebur128')) report.quality.flags.push('响度不可用，使用 RMS');
    return {
      assetId,
      sourceHash: hash,
      sourcePath: rel,
      shotId: shortId('s', hash, startMs, endMs),
      startMs,
      endMs,
      durationMs: endMs - startMs,
      captureTime: meta!.capturedAt,
      date: meta!.date,
      captureTimeSource: meta!.timeSource,
      kind: meta!.image ? 'image' : meta!.hasVideo ? 'video' : 'audio',
      width: meta!.width,
      height: meta!.height,
      fps: meta!.fps,
      ...report,
      analysisVersion: version,
      status: 'pending',
      reasons: [...report.quality.flags],
    };
  });
  signal.throwIfAborted();
  if ((await sourceHash(file)) !== hash) throw Error('分析过程中素材已变化');
  const asset: Asset = {
    assetId,
    sourceHash: hash,
    sourcePath: rel,
    aliases: [],
    durationMs,
    key,
    meta,
    shotCount: shots.length,
    lufs: measured.integrated,
    truePeakDb: measured.truePeak,
  };
  v.put('shots/' + key, shots);
  v.put('checks/' + key, digest(shots));
  storeCache(v, 'assets/' + key, asset);
  return asset;
}
function retainProtection(v: Vault, next: Asset[]) {
  const flags = v.get<Record<string, { favorite?: boolean; protected?: boolean; excluded?: boolean }>>(
    'flags',
    {},
  );
  if (!Object.values(flags).some((m) => m.protected || m.favorite)) return;
  const old = manifest(v);
  let dirty = false;
  for (const asset of next) {
    const before = old.assets.find((a) => a.assetId === asset.assetId);
    if (!before || before.key === asset.key) continue;
    const ranges = v
      .get<ShotRecord[]>('shots/' + before.key, [])
      .filter((r) => flags[r.shotId]?.protected || flags[r.shotId]?.favorite);
    for (const shot of v.get<ShotRecord[]>('shots/' + asset.key, [])) {
      const matches = ranges.filter((r) => r.endMs > shot.startMs && r.startMs < shot.endMs);
      if (!matches.length) continue;
      const mark = flags[shot.shotId] ?? {};
      flags[shot.shotId] = {
        protected: mark.protected || matches.some((r) => flags[r.shotId].protected),
        favorite: mark.favorite || matches.some((r) => flags[r.shotId].favorite),
        excluded: false,
      };
      dirty = true;
    }
  }
  if (dirty) v.put('flags', flags);
}
export async function startIndex(v: Vault, threshold?: number, wait = false) {
  const controller = new AbortController();
  const entry = await v.lock(async () => {
    const old = status(v);
    if (old.state === 'running' || jobs.has(v.root)) return null;
    const extra=['music','sfx'].flatMap(dir=>{
      const folder=path.join(v.project,dir);
      return fs.existsSync(folder)?fs.readdirSync(folder,{withFileTypes:true}).filter(f=>f.isFile()&&/\.(mp3|wav|aac|flac|m4a|ogg)$/i.test(f.name)).map(f=>dir+'/'+f.name):[];
    });
    const files = fs
      .readdirSync(path.join(v.project, 'assets'), { withFileTypes: true })
      .filter(
        (f) =>
          f.isFile() &&
          /\.(mp4|mov|m4v|mkv|webm|avi|mp3|wav|aac|flac|m4a|ogg|jpe?g|webp|png|heic|avif)$/i.test(f.name),
      )
      .map((f) => 'assets/' + f.name).concat(extra)
      .sort();
    const job: Job = {
      state: 'running',
      pid: process.pid,
      total: files.length,
      completed: 0,
      reused: 0,
      analyzed: 0,
      errors: [],
      started: Date.now(),
      threshold: threshold ?? ('threshold' in old ? old.threshold : manifest(v).threshold),
      elapsedMs: 0,
      stage: '整理素材',
    };
    v.put('jobs/index', job);
    jobs.set(v.root, controller);
    return { files, job };
  });
  if (!entry) return status(v);
  const { files, job } = entry;
  const signal = controller.signal;
  const control = setInterval(() => {
    try {
      const msg = v.get<{ started: number; reason: string } | null>('jobs/control', null);
      if (msg?.started === job.started) controller.abort(msg.reason);
    } catch {
      /* 控制文件错误不影响原始素材 */
    }
  }, 350);
  control.unref();
  const work = cancellableMedia(signal, async () => {
    const assets = new Map<string, Asset>();
    try {
      for (const rel of files) {
        signal.throwIfAborted();
        job.stage = '技术分析 · ' + rel;
        v.put('jobs/index', job);
        try {
          const a = await analyze(v, rel, job.threshold, job, signal);
          const prior = assets.get(a.assetId);
          if (prior) prior.aliases.push(rel);
          else assets.set(a.assetId, a);
        } catch (e) {
          signal.throwIfAborted();
          job.errors.push(
            rel + '：' + (e instanceof Error ? e.message : '分析失败').replaceAll(v.project, '').split('\n')[0],
          );
        }
        job.completed++;
        job.elapsedMs = Date.now() - job.started;
        v.put('jobs/index', job);
      }
      await v.lock(async () => {
        signal.throwIfAborted();
        const list = [...assets.values()];
        const revision = digest(list.map((a) => [a.key, a.sourcePath, a.aliases])).slice(0, 24);
        retainProtection(v, list);
        cachedRows.delete(v.root);
        v.put('manifest', { assets: list, threshold: job.threshold, revision, version });
        job.state = job.errors.length ? 'failed' : 'completed';
        job.stage = job.errors.length ? '部分失败，可重试' : '索引完成';
      });
    } catch (e) {
      job.state = signal.aborted ? (signal.reason === 'paused' ? 'paused' : 'cancelled') : 'failed';
      if (!signal.aborted) job.errors.push('索引失败，请检查空间、路径和缓存');
      job.stage = job.state;
    } finally {
      clearInterval(control);
      jobs.delete(v.root);
      job.elapsedMs = Date.now() - job.started;
      v.put('jobs/index', job);
    }
    return job;
  });
  if (wait) return work;
  void work.catch(() => jobs.delete(v.root));
  return job;
}
export function stopIndex(v: Vault, pause: boolean) {
  const c = jobs.get(v.root);
  if (!c) {
    const job = status(v);
    if (job.state !== 'running' || !('started' in job)) throw Error('当前没有运行中的索引任务');
    v.put('jobs/control', { started: job.started, reason: pause ? 'paused' : 'cancelled' });
    return { requested: true };
  }
  c.abort(pause ? 'paused' : 'cancelled');
  return { requested: true };
}
export function assetFor(v: Vault, id: string) {
  const asset = manifest(v).assets.find((a) => a.assetId === id);
  if (!asset) throw Error('素材 ID 不存在');
  return asset;
}
export function shotFor(v: Vault, id: string) {
  const s = readShots(v).find((s) => s.shotId === id);
  if (!s) throw Error('镜头不存在或已过期');
  return s;
}
export function libraryRevision(v: Vault) {
  return shortId(
    'l',
    manifest(v).revision,
    v.get('flags', {}),
    v.get('semantic-index', {}),
    v.get('transcript-index', {}),
    v.get('action-triplets', {}),
  );
}
