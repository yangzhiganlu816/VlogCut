import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Clip, ProjectDocument } from '@vlogcut/core';
import { getProjectDuration } from '@vlogcut/core';
import { sourceHash } from './perception/runtime.js';
import { collectSceneResourceHashes } from './scene-rasterizer.js';
import { resolveProjectCacheDir } from './cache-dir.js';

export const PREVIEW_ALGO_VERSION = '3.2.0-b2';
export const SMART_RENDER_ALGO_VERSION = '3.3.0-sr1';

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
  const sceneResHashes = new Map<string, Record<string, string>>();
  const lutHashes = new Map<string, string>();
  const trackMeta = new Map<string, { index: number; id: string; kind: string; role?: string; muted?: boolean }>();
  doc.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      trackMeta.set(c.id, { index: ti, id: t.id, kind: t.kind, role: t.role, muted: t.muted });
    }
  });
  for (const c of allClips) {
    if (c.src && !sourceHashes.has(c.src)) {
      const abs = path.resolve(projectDir, c.src);
      if (fs.existsSync(abs)) {
        sourceHashes.set(c.src, await sourceHash(abs));
        if (c.type === 'scene' && c.src.toLowerCase().endsWith('.html')) {
          try {
            sceneResHashes.set(c.src, collectSceneResourceHashes(abs, fs.readFileSync(abs, 'utf8')));
          } catch {
            sceneResHashes.set(c.src, {});
          }
        }
      }
    }
    if (c.filter?.lutPath && !lutHashes.has(c.filter.lutPath)) {
      const absLut = path.resolve(projectDir, c.filter.lutPath);
      if (fs.existsSync(absLut)) lutHashes.set(c.filter.lutPath, await sourceHash(absLut));
    }
  }

  const cacheDir = resolveProjectCacheDir(projectDir, 'preview-blocks');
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
      docWidth: doc.width,
      docHeight: doc.height,
      docFps: doc.fps,
      customCss: doc.customCss,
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
        track: trackMeta.get(c.id),
        srcHash: c.src ? sourceHashes.get(c.src) : undefined,
        sceneResourceHashes: c.type === 'scene' && c.src ? sceneResHashes.get(c.src) : undefined,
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
        transitionIn: c.transitionIn,
        transitionOut: c.transitionOut,
        filter: c.filter,
        lutHash: c.filter?.lutPath ? lutHashes.get(c.filter.lutPath) : undefined,
        transform: c.transform,
        keyframes: c.keyframes,
        text: c.text,
        className: c.className,
        overrides: c.overrides ?? [],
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

/**
 * Splits a multi-clip timeline into independently cacheable video-only blocks for
 * full-resolution Smart Render (e.g. 1080p/4K NVENC). Unlike planPreviewBlocks,
 * continuous audio/BGM/voiceover tracks do NOT block visual splitting because
 * audio is mixed once across the full timeline while unchanged video blocks are
 * stream-copied (-c:v copy).
 */
export async function planSmartRenderBlocks(
  projectDir: string,
  doc: ProjectDocument,
  options: {
    width: number;
    height: number;
    fps: number;
    crf: number;
    encoder: string;
    fastPreview: boolean;
    preferProxy: boolean;
  },
): Promise<PreviewBlock[]> {
  const totalDur = Math.max(0.1, getProjectDuration(doc));
  const videoTracks = doc.tracks.filter((t) => !t.hidden && t.kind === 'video');
  const mainTrack = videoTracks[0];
  if (!mainTrack) return [];

  const mainClips = [...mainTrack.clips].filter((c) => !c.disabled).sort((a, b) => a.at - b.at);
  if (mainClips.length < 2) return [];

  const visualClips = doc.tracks
    .filter((t) => !t.hidden)
    .flatMap((t) => t.clips.filter((c) => !c.disabled && c.type !== 'audio'));

  const totalMs = ms(totalDur);
  const splitPointsMs = new Set<number>([0, totalMs]);
  for (let i = 0; i < mainClips.length - 1; i++) {
    const cur = mainClips[i]!;
    const next = mainClips[i + 1]!;
    if (cur.transitionOut && cur.transitionOut.type !== 'none') continue;
    const boundaryMs = ms(cur.at + cur.duration);
    if (boundaryMs <= 20 || boundaryMs >= totalMs - 20) continue;
    if (ms(next.at) < boundaryMs - 5) continue;
    const crossed = visualClips.some((c) => {
      if (c.id === cur.id || c.type === 'adjustment') return false;
      const cs = ms(c.at);
      const ce = ms(c.at + c.duration);
      return cs < boundaryMs - 2 && ce > boundaryMs + 2;
    });
    if (!crossed) splitPointsMs.add(boundaryMs);
  }

  const boundaries = [...splitPointsMs].sort((a, b) => a - b);
  if (boundaries.length < 3) return [];

  const sourceHashes = new Map<string, string>();
  const sceneResHashes = new Map<string, Record<string, string>>();
  const lutHashes = new Map<string, string>();
  const trackMeta = new Map<string, { index: number; id: string; kind: string; role?: string }>();
  doc.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      trackMeta.set(c.id, { index: ti, id: t.id, kind: t.kind, role: t.role });
    }
  });

  for (const c of visualClips) {
    if (c.src && !sourceHashes.has(c.src)) {
      const abs = path.resolve(projectDir, c.src);
      if (fs.existsSync(abs)) {
        sourceHashes.set(c.src, await sourceHash(abs));
        if (c.type === 'scene' && c.src.toLowerCase().endsWith('.html')) {
          try {
            sceneResHashes.set(c.src, collectSceneResourceHashes(abs, fs.readFileSync(abs, 'utf8')));
          } catch {
            sceneResHashes.set(c.src, {});
          }
        }
      }
    }
    if (c.filter?.lutPath && !lutHashes.has(c.filter.lutPath)) {
      const absLut = path.resolve(projectDir, c.filter.lutPath);
      if (fs.existsSync(absLut)) lutHashes.set(c.filter.lutPath, await sourceHash(absLut));
    }
  }

  const cacheDir = resolveProjectCacheDir(projectDir, 'smart-blocks');
  fs.mkdirSync(cacheDir, { recursive: true });

  const blocks: PreviewBlock[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startMs = boundaries[i]!;
    const endMs = boundaries[i + 1]!;
    if (endMs <= startMs) continue;

    const overlapping = visualClips
      .filter((c) => ms(c.at + c.duration) > startMs + 2 && ms(c.at) < endMs - 2)
      .sort((a, b) => a.id.localeCompare(b.id));

    const payload = {
      algo: SMART_RENDER_ALGO_VERSION,
      docWidth: doc.width,
      docHeight: doc.height,
      docFps: doc.fps,
      customCss: doc.customCss,
      width: options.width,
      height: options.height,
      fps: options.fps,
      crf: options.crf,
      encoder: options.encoder,
      fastPreview: options.fastPreview,
      preferProxy: options.preferProxy,
      startMs,
      endMs,
      clips: overlapping.map((c: Clip) => ({
        id: c.id,
        type: c.type,
        track: trackMeta.get(c.id),
        srcHash: c.src ? sourceHashes.get(c.src) : undefined,
        sceneResourceHashes: c.type === 'scene' && c.src ? sceneResHashes.get(c.src) : undefined,
        atMs: c.type === 'adjustment' ? Math.max(0, ms(c.at) - startMs) : ms(c.at) - startMs,
        durMs:
          c.type === 'adjustment'
            ? Math.min(endMs - startMs, ms(c.at + c.duration) - startMs) - Math.max(0, ms(c.at) - startMs)
            : ms(c.duration),
        inMs: ms(c.inPoint),
        outMs: ms(c.outPoint),
        speed: c.speed,
        reverse: c.reverse,
        transitionIn: c.transitionIn,
        transitionOut: c.transitionOut,
        filter: c.filter,
        lutHash: c.filter?.lutPath ? lutHashes.get(c.filter.lutPath) : undefined,
        transform: c.transform,
        keyframes: c.keyframes,
        text: c.text,
        className: c.className,
        overrides: c.overrides ?? [],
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
