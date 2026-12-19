import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Clip, ProjectDocument } from '@vlogcut/core';
import { getProjectDuration } from '@vlogcut/core';
import { sourceHash } from './perception/runtime.js';

export const PREVIEW_ALGO_VERSION = '3.0.0-p1';

export interface PreviewBlock {
  blockIndex: number;
  startSec: number;
  endSec: number;
  clipIds: string[];
  hash: string;
  cachePath: string;
  cached: boolean;
}

export interface PreviewRenderTimings {
  openAndValidateMs: number;
  probeMs: number;
  cacheCheckMs: number;
  encodeMs: number;
  concatMs: number;
  totalMs: number;
  cacheHits: number;
  cacheMisses: number;
  usedProxies: number;
}

const ms = (s: number) => Math.round(s * 1000);

/**
 * Splits a timeline into independent contiguous blocks separated only at clean
 * non-overlapping boundaries (no active cross-transitions, no J/L audio overlaps,
 * no multi-track visual overlays spanning across the boundary).
 * This enables per-block 480p preview caching and <2s partial re-renders when 1 clip changes.
 */
export async function planPreviewBlocks(
  projectDir: string,
  doc: ProjectDocument,
  options: { width: number; height: number; fps: number; crf: number; preferProxy: boolean },
): Promise<PreviewBlock[]> {
  const totalDur = Math.max(0.1, getProjectDuration(doc));
  const videoTracks = doc.tracks.filter((t) => !t.hidden && t.kind === 'video');
  const mainTrack = videoTracks[0];
  if (!mainTrack || !mainTrack.clips.length) return [];

  const mainClips = [...mainTrack.clips].filter((c) => !c.disabled).sort((a, b) => a.at - b.at);
  const allClips = doc.tracks.filter((t) => !t.hidden).flatMap((t) => t.clips.filter((c) => !c.disabled));

  // Collect candidate split points between sequential main clips where no transition/audio/overlay crosses
  const splitPointsMs = new Set<number>([0, ms(totalDur)]);
  for (let i = 0; i < mainClips.length - 1; i++) {
    const cur = mainClips[i];
    const next = mainClips[i + 1];
    if (cur.transitionOut && cur.transitionOut.type !== 'none') continue;
    const boundaryMs = ms(cur.at + cur.duration);
    if (Math.abs(boundaryMs - ms(next.at)) > 5) continue;
    const crossed = allClips.some((c) => {
      if (c.id === cur.id) return false;
      const cs = ms(c.at);
      const ce = ms(c.at + c.duration);
      return cs < boundaryMs - 2 && ce > boundaryMs + 2 && c.type !== 'adjustment';
    });
    if (!crossed) splitPointsMs.add(boundaryMs);
  }

  const boundaries = [...splitPointsMs].sort((a, b) => a - b);
  const sourceHashes = new Map<string, string>();
  for (const c of allClips) {
    if (c.src && !sourceHashes.has(c.src)) {
      const abs = path.resolve(projectDir, c.src);
      if (fs.existsSync(abs)) sourceHashes.set(c.src, await sourceHash(abs));
    }
  }

  const cacheDir = path.join(projectDir, '.vlogcut', 'cache', 'preview-blocks');
  fs.mkdirSync(cacheDir, { recursive: true });

  const blocks: PreviewBlock[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startMs = boundaries[i];
    const endMs = boundaries[i + 1];
    if (endMs <= startMs) continue;

    const overlapping = allClips
      .filter((c) => ms(c.at + c.duration) > startMs + 2 && ms(c.at) < endMs - 2)
      .sort((a, b) => a.id.localeCompare(b.id));

    const payload = {
      algo: PREVIEW_ALGO_VERSION,
      width: options.width,
      height: options.height,
      fps: options.fps,
      crf: options.crf,
      preferProxy: options.preferProxy,
      startMs,
      endMs,
      clips: overlapping.map((c: Clip) => ({
        id: c.id,
        type: c.type,
        srcHash: c.src ? sourceHashes.get(c.src) : undefined,
        atMs: ms(c.at),
        durMs: ms(c.duration),
        inMs: ms(c.inPoint),
        outMs: ms(c.outPoint),
        speed: c.speed,
        reverse: c.reverse,
        volume: c.volume,
        muted: c.muted,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        audioAutomation: c.audioAutomation,
        audioEq: c.audioEq,
        transitionOut: c.transitionOut,
        filter: c.filter,
        transform: c.transform,
        keyframes: c.keyframes,
        text: c.text,
      })),
    };
    const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const cachePath = path.join(cacheDir, `${hash}.mp4`);
    const cached = fs.statSync(cachePath, { throwIfNoEntry: false })?.size ? true : false;
    blocks.push({
      blockIndex: i,
      startSec: startMs / 1000,
      endSec: endMs / 1000,
      clipIds: overlapping.map((c) => c.id),
      hash,
      cachePath,
      cached,
    });
  }

  return blocks;
}
