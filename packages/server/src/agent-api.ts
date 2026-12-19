import fs from 'node:fs';
import path from 'node:path';
import {runTechniqueAudit} from '@vlogcut/core/intelligence';
import {Vault} from './intelligence/vault.js';
import {readShots} from './intelligence/library.js';
import {project} from './intelligence/plans.js';
import { parseFilmHtml } from '@vlogcut/core';
import {
  encodeCompactList,
  getTimelineDigest,
  paginateWithSoftGuard,
  revisionOf,
} from '@vlogcut/core/token-optimizer';
import {
  clusterMedia,
  extractLightweightAudio,
  generateContactSheet,
  generateFullFrame,
  getTierZero,
  probeMediaMetadata,
  type AnalysisOptions,
} from '@vlogcut/media';
import { versionInfo, history } from './history.js';
import type { ProjectStore } from './project-store.js';

export interface TimelineQuery {
  sinceRevision?: string;
  knownRevision?: string;
  trackId?: string;
  limit?: number;
  offset?: number;
}
// 用点号展开标量，数组保留完整 JSON，避免嵌套对象令整张 TOON 表退化为逐行键值。
function columns(value: object, prefix = '', out: Record<string, unknown> = {}) {
  for (const [key, v] of Object.entries(value)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length)
      columns(v, `${prefix}${key}.`, out);
    else out[prefix + key] = v && typeof v === 'object' ? JSON.stringify(v) : v;
  }
  return out;
}
export function compactTimeline(store: ProjectStore, id: string, query: TimelineQuery) {
  const file = store.resolveSafeProjectFile(id, 'film.html');
  const html = fs.readFileSync(file, 'utf8');
  const revision = revisionOf(html);
  const open = store.listAnnotations(id).filter((a) => a.status === 'open');
  const since = query.sinceRevision ?? query.knownRevision;
  if (since === revision) return { projectId: id, revision, timelineUnchanged: true, open };
  const digest = getTimelineDigest({ project: parseFilmHtml(html, { id }), revision }, since, (base) => {
    const entry = history(file).find((v) => v.revision === base);
    if (!entry) return;
    try {
      return parseFilmHtml(versionInfo(file, entry.id).html, { id });
    } catch {
      return;
    }
  });
  if (digest.timelineUnchanged) return { ...digest, open };
  const { tracks, clips, ...rest } = digest;
  const rows = clips.filter((c) => !query.trackId || c.trackId === query.trackId).map((c) => columns(c));
  return {
    ...rest,
    open,
    tracks: encodeCompactList(
      'tracks',
      tracks.filter((t) => !query.trackId || t.id === query.trackId),
    ),
    ...paginateWithSoftGuard(rows, {
      name: 'clips',
      limit: query.limit,
      offset: query.offset,
      fields: [
        'trackId',
        'position',
        'id',
        'type',
        'name',
        'src',
        'text.content',
        'at',
        'duration',
        'inPoint',
        'outPoint',
        'speed',
      ],
    }),
  };
}

export interface PerceptionQuery extends AnalysisOptions {
  mode: 'library' | 'metadata' | 'analysis' | 'audio';
  src?: string;
  transcript?: string;
  limit?: number;
  offset?: number;
}
function source(store: ProjectStore, id: string, src: string) {
  const root = fs.realpathSync(store.getProjectDir(id));
  const file = fs.realpathSync(store.resolveSafeProjectFile(id, src));
  const rel = path.relative(root, file);
  if (path.isAbsolute(rel) || rel.startsWith('..') || !fs.statSync(file).isFile())
    throw new Error('Forbidden media path');
  return file;
}
export async function perceive(store: ProjectStore, id: string, q: PerceptionQuery) {
  if (q.mode === 'library') {
    const files = (await store.listMediaFiles(id)).filter((f) => f.kind !== 'scene');
    const results = await Promise.allSettled(
      files.map(async (f) => ({
        ...(await probeMediaMetadata(source(store, id, f.relativePath))),
        filePath: f.relativePath,
      })),
    );
    const metadata = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failures = results.flatMap((r, i) =>
      r.status === 'rejected' ? [{ filePath: files[i].relativePath, error: String(r.reason) }] : [],
    );
    const index = clusterMedia(metadata);
    const rows = index.days.flatMap((day) =>
      day.groups.flatMap((group, i) => group.map((m) => columns({ ...m, group: i }))),
    );
    rows.push(...failures);
    return {
      tier: 0,
      visionTokens: 0,
      failed: failures.length,
      ...paginateWithSoftGuard(rows, { name: 'library', limit: q.limit, offset: q.offset }),
    };
  }
  if (!q.src) throw new Error('src is required');
  const file = source(store, id, q.src);
  if (q.mode === 'metadata') return { ...(await probeMediaMetadata(file)), filePath: q.src };
  if (q.mode === 'audio')
    return {
      audioPath: await extractLightweightAudio(
        file,
        path.join(store.getProjectDir(id), '.vlogcut', 'cache', 'audio'),
      ),
      sampleRate: 16000,
      channels: 1,
    };
  if (q.mode !== 'analysis') throw new Error('未知感知模式');
  const result = await getTierZero(file, q);
  return { ...result, metadata: { ...result.metadata, filePath: q.src } };
}
export interface LookQuery {
  src: string;
  timeSec?: number;
  mode?: 'frame' | 'contact-sheet';
  grid?: 3 | 4;
}
export async function look(store: ProjectStore, id: string, q: LookQuery) {
  const cacheDir = path.join(store.getProjectDir(id), '.vlogcut', 'cache', 'looks');
  const file = source(store, id, q.src);
  const result =
    q.mode === 'contact-sheet'
      ? await generateContactSheet(file, { grid: q.grid, cacheDir })
      : await generateFullFrame(file, q.timeSec, cacheDir);
  const vault=new Vault(store,id);
  return {
    ...result,
    audit:encodeCompactList('audit',runTechniqueAudit(project(vault).doc,readShots(vault)).slice(0,12),{shared:true}),
    url: `/api/projects/${encodeURIComponent(id)}/files/.vlogcut/cache/looks/${path.basename(result.imagePath)}`,
  };
}
