import fs from 'node:fs';
import {
  batchAddSubtitles,
  parseSrtSubtitles,
  prepareNarrationScript,
  type NarrationLineInput,
} from '@vlogcut/core';
import { project } from './plans.js';
import { Vault } from './vault.js';

export async function importSrtSubtitles(
  v: Vault,
  input: {
    srtPath?: string;
    srtContent?: string;
    stylePresetId?: string;
    trackId?: string;
    offsetSec?: number;
    replaceTrack?: boolean;
    expectedRevision?: string;
  },
) {
  let raw = input.srtContent;
  let resolvedPath: string | undefined;
  if (!raw && input.srtPath) {
    const normalized = input.srtPath.replaceAll('\\', '/').replace(/^\/+/, '');
    if (normalized.includes('..')) {
      throw Error('字幕路径不允许包含越界目录');
    }
    const abs = v.store.resolveSafeProjectFile(v.id, normalized);
    if (!fs.existsSync(abs)) throw Error(`SRT 文件不存在：${normalized}`);
    raw = fs.readFileSync(abs, 'utf8');
    resolvedPath = normalized;
  }
  if (!raw) throw Error('必须提供 srtPath 或 srtContent');

  const cues = parseSrtSubtitles(raw);
  if (cues.length === 0) throw Error('未能从 SRT 内容解析出有效字幕条目');

  const cur = project(v);
  if (input.expectedRevision && cur.revision !== input.expectedRevision) {
    throw Error(`工程版本已变化（期望 ${input.expectedRevision}，当前 ${cur.revision}），拒绝导入字幕`);
  }

  const offset = input.offsetSec ?? 0;
  const presetId = input.stylePresetId ?? 'subtitle-pill-cn';
  let doc = structuredClone(cur.doc);

  if (input.replaceTrack) {
    const targetTrack = input.trackId
      ? doc.tracks.find((t) => t.id === input.trackId)
      : doc.tracks.find((t) => t.kind === 'text');
    if (targetTrack?.locked) {
      throw Error(`目标字幕轨道已锁定（${targetTrack.id}），拒绝替换`);
    }
    if (targetTrack) {
      targetTrack.clips = targetTrack.clips.filter((c) => c.type !== 'subtitle');
    }
  }

  const items = cues
    .map((c) => ({
      start: Math.max(0, Number((c.start + offset).toFixed(3))),
      end: Math.max(0.05, Number((c.end + offset).toFixed(3))),
      text: c.text,
    }))
    .filter((c) => c.end > c.start);

  const mutated = batchAddSubtitles(doc, items, presetId, input.trackId, 'system');
  doc = mutated.project;

  const saved = await v.store.saveProject(v.id, doc, {
    source: 'system',
    action: 'subtitle.import_srt',
    summary: `导入 ${items.length} 条 SRT 字幕（预设 ${presetId}）`,
  });

  return {
    srtPath: resolvedPath,
    importedCount: items.length,
    stylePresetId: presetId,
    trackId: input.trackId ?? doc.tracks.find((t) => t.kind === 'text')?.id ?? 'track-text',
    projectRevision: saved.revision,
    affectedClipIds: mutated.affectedClipIds ?? [],
  };
}

export function prepareProjectNarration(input: {
  lines: NarrationLineInput[];
  maxSubtitleUnits?: number;
  defaultGapSec?: number;
}) {
  const prepared = prepareNarrationScript(input.lines, {
    maxSubtitleUnits: input.maxSubtitleUnits,
    defaultGapSec: input.defaultGapSec,
  });
  return {
    count: prepared.length,
    lines: prepared,
  };
}
