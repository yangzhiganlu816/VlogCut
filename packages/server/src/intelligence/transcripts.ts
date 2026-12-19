import fs from 'node:fs';
import path from 'node:path';
import { getProjectDuration, serializeFilmHtml } from '@vlogcut/core';
import {
  parseTranscript,
  transcriptEdit,
  mapSegment,
  suggestions,
  type Segment,
} from '@vlogcut/core/intelligence';
import { extractLightweightAudio } from '@vlogcut/media';
import { Vault, shortId, digest } from './vault.js';
import { assetFor, currentSource, transcripts, manifest, readShots } from './library.js';
import { project } from './plans.js';
import type { CloudInput } from './provider.js';

export async function importTranscript(
  v: Vault,
  assetId: string,
  raw: string | unknown[],
  source: string,
  offset = 0,
  append = false,
  expectedHash?: string,
) {
  const a = assetFor(v, assetId);
  if (expectedHash && expectedHash !== a.sourceHash) throw Error('转写来源不匹配');
  await currentSource(v, a);
  const incoming: Segment[] = parseTranscript(raw, offset).map((s) => {
    if (s.endMs > a.durationMs) throw Error('转写范围越界');
    return {
      ...s,
      source,
      sourceHash: a.sourceHash,
      assetId,
      segmentId: s.segmentId ?? shortId('t', assetId, s.startMs, s.endMs),
    };
  });
  return v.lock(async () => {
    const existing = transcripts(v, assetId);
    const rows = append ? [...existing] : [];
    for (const s of incoming) {
      const same = rows.find(
        (r) =>
          r.segmentId === s.segmentId ||
          (r.text.trim() === s.text.trim() && r.startMs < s.endMs && r.endMs > s.startMs),
      );
      if (same) {
        if (!append) throw Error('句段 ID 或文稿重复');
        continue;
      }
      rows.push(s);
    }
    for (const l of existing.filter((r) => r.locked)) {
      const match = rows.find((r) => r.segmentId === l.segmentId);
      if (!match || match.text !== l.text || match.startMs !== l.startMs || match.endMs !== l.endMs)
        throw Error('导入会覆盖锁定句段');
      Object.assign(match, l);
    }
    return save(v, assetId, rows);
  });
}
function save(v: Vault, assetId: string, rows: Segment[]) {
  rows.sort((a, b) => a.startMs - b.startMs);
  const index = v.get<Record<string, string>>('transcript-index', {});
  index[assetId] = digest(rows);
  v.put('transcripts/' + assetId, rows);
  v.put('transcript-index', index);
  return { assetId, revision: index[assetId], count: rows.length };
}
export async function correct(
  v: Vault,
  a: { assetId: string; segmentId: string; text?: string; locked?: boolean; mark?: string },
) {
  return v.lock(async () => {
    const lines = transcripts(v, a.assetId);
    const s = lines.find((s) => s.segmentId === a.segmentId);
    if (!s) throw Error('句段不存在');
    if (a.text !== undefined) {
      if (s.locked) throw Error('请先解锁句段');
      s.text = a.text;
      s.source = 'manual';
      delete s.words;
    }
    if (a.mark !== undefined) Object.assign(s, { mark: a.mark });
    if (a.locked !== undefined) s.locked = a.locked;
    return save(v, a.assetId, lines);
  });
}
export function lines(v: Vault, assetId?: string, query = '') {
  const { doc } = project(v);
  return manifest(v)
    .assets.filter((a) => !assetId || assetId === a.assetId)
    .flatMap((a) => {
      const list = transcripts(v, a.assetId),
        hints = new Map(suggestions(list).map((r) => [r.segmentId, r.reasons]));
      const clips = doc.tracks.flatMap((t) => t.clips.filter((c) => c.src === a.sourcePath && !c.disabled));
      return list
        .filter((l) => l.text.toLowerCase().includes(query.toLowerCase()))
        .map((l) => ({
          ...l,
          suggestions: hints.get(l.segmentId),
          mappings: clips.flatMap((c) => {
            const m = mapSegment(c, l);
            return m ? [m] : [];
          }),
        }));
    });
}
export async function editLines(
  v: Vault,
  a: {
    assetId: string;
    segmentIds: string[];
    action: 'cut' | 'remove-caption' | 'subtitles';
    clipId?: string;
    paddingMs: number;
    expectedRevision: string;
    previewId?: string;
    wordRange?: [number, number];
  },
) {
  const asset = assetFor(v, a.assetId);
  await currentSource(v, asset);
  const { doc, revision } = project(v);
  if (revision !== a.expectedRevision) throw Error('时间轴已变化');
  const selected = transcripts(v, a.assetId).filter((l) => a.segmentIds.includes(l.segmentId));
  if (selected.length !== a.segmentIds.length) throw Error('部分句段已失效');
  if (a.wordRange) {
    const [i, j] = a.wordRange;
    const row = selected[0];
    if (selected.length !== 1 || !row.words?.[i] || !row.words[j] || j < i)
      throw Error('缺少有效逐词时码，仅可按整句剪辑');
    row.startMs = row.words[i].startMs;
    row.endMs = row.words[j].endMs;
    row.text = row.words
      .slice(i, j + 1)
      .map((w) => w.text)
      .join('');
  }
  if (a.action === 'cut') {
    const protectedShots = readShots(v).filter((s) => s.protected || s.favorite);
    for (const c of doc.tracks
      .flatMap((t) => t.clips)
      .filter((c) => c.src === asset.sourcePath && (!a.clipId || a.clipId === c.id))) {
      for (const line of selected) {
        const cut = mapSegment(c, line);
        if (!cut) continue;
        for (const shot of protectedShots)
          for (const ref of doc.tracks.flatMap((t) => t.clips).filter((x) => x.src === shot.sourcePath)) {
            const r = mapSegment(ref, shot);
            if (r && r.atMs < cut.endMs && r.endMs > cut.atMs) throw Error('剪除区间涉及收藏或保护镜头');
          }
      }
    }
  }
  const next = transcriptEdit(doc, asset.sourcePath, selected, a.action, a.clipId, a.paddingMs);
  if (a.action === 'cut') {
    const before = lines(v).filter((l) => l.locked);
    const sources = new Map(manifest(v).assets.map((a) => [a.assetId, a.sourcePath]));
    for (const l of before) {
      const durations = next.tracks
        .flatMap((t) => t.clips.filter((c) => c.src === sources.get(l.assetId)))
        .map((c) => mapSegment(c, l))
        .filter(Boolean);
      if (
        durations.reduce((n, m) => n + m!.endMs - m!.atMs, 0) <
        l.mappings.reduce((n, m) => n + m.endMs - m.atMs, 0)
      )
        throw Error('联动将剪掉锁定句段');
    }
  }
  const previewId = shortId('edit', revision, serializeFilmHtml(next), selected);
  const summary = {
    previewId,
    before: getProjectDuration(doc),
    after: getProjectDuration(next),
    selection: selected.length,
    action: a.action,
    affectedTracks: next.tracks
      .filter((t) => JSON.stringify(t) !== JSON.stringify(doc.tracks.find((x) => x.id === t.id)))
      .map((t) => t.name),
  };
  if (!a.previewId) return summary;
  if (a.previewId !== previewId) throw Error('预演已过期');
  const saved = await v.store.saveProject(v.id, next, {
    source: 'codex',
    expectedRevision: revision,
    action: 'transcript',
    summary: '文稿剪辑',
  });
  return { ...summary, revision: saved.revision };
}
export function chunks(v: Vault, assetId: string) {
  const asset = assetFor(v, assetId);
  if (!asset.meta.hasAudio) throw Error('素材没有音轨');
  return Array.from({ length: Math.ceil(asset.durationMs / 299000) }, (_, i) => ({
    taskId: shortId('asr', asset.sourceHash, i),
    assetId,
    startMs: i * 299000,
    endMs: Math.min(asset.durationMs, i * 299000 + 300000),
    sourceHash: asset.sourceHash,
    status: v.get('jobs/' + shortId('asr', asset.sourceHash, i), 'waiting-agent'),
  }));
}
export async function asrInput(
  v: Vault,
  assetId: string,
  taskId: string,
  terms: string[],
): Promise<CloudInput> {
  const chunk = chunks(v, assetId).find((c) => c.taskId === taskId);
  if (!chunk) throw Error('音频任务无效');
  const file = await currentSource(v, assetFor(v, assetId));
  const wav = await extractLightweightAudio(file, path.join(v.project, '.vlogcut', 'cache', 'audio'), {
    startMs: chunk.startMs,
    endMs: chunk.endMs,
  });
  return {
    taskId,
    kind: 'audioTranscription',
    prompt: terms.join('、'),
    audio: { bytes: await fs.promises.readFile(wav), minutes: (chunk.endMs - chunk.startMs) / 60000 },
  };
}
export async function acceptASR(v: Vault, assetId: string, taskId: string, result: unknown) {
  const chunk = chunks(v, assetId).find((c) => c.taskId === taskId);
  const data = result as {
    language?: string;
    segments?: { start: number; end: number; text: string; speaker?: string }[];
  };
  if (!chunk || !Array.isArray(data?.segments)) throw Error('Provider 未返回带时间戳的 segments，未写入');
  const raw = data.segments.map((s) => ({
    startMs: Math.round(s.start * 1000),
    endMs: Math.round(s.end * 1000),
    text: s.text,
    speakerId: s.speaker,
    language: data.language,
  }));
  if (raw.some((s) => s.endMs > chunk.endMs - chunk.startMs)) throw Error('转写超出音频段');
  const saved = await importTranscript(v, assetId, raw, 'cloud', chunk.startMs, true, chunk.sourceHash);
  v.put('jobs/' + taskId, 'completed');
  return saved;
}
