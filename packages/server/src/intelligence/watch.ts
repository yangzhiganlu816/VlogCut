import fs from 'node:fs';
import path from 'node:path';
import {
  PREVIEW_ALGO_VERSION,
  collectSceneResourceHashes,
  reviewProxy,
  renderProjectToMp4,
  generateContactSheet,
  probeMediaMetadata,
  sourceHash,
  type ProxySource,
} from '@vlogcut/media';
import { runTechniqueAudit, type EditPlan } from '@vlogcut/core/intelligence';
import type { ProjectDocument } from '@vlogcut/core';
import { readShots, manifest, currentSource } from './library.js';
import { shortId, type Vault } from './vault.js';
import { provider, type CloudInput } from './provider.js';

export async function computeWatchContentHash(projectDir: string, doc: ProjectDocument): Promise<string> {
  const root = path.resolve(projectDir);
  const fileHashes: Record<string, string> = {};
  const sceneResHashes: Record<string, Record<string, string>> = {};
  const hashProjectFile = async (rel: string): Promise<string> => {
    const abs = path.resolve(root, rel);
    const diff = path.relative(root, abs);
    if (!diff || diff === '..' || diff.startsWith(`..${path.sep}`) || path.isAbsolute(diff)) return 'OUTSIDE';
    const st = fs.statSync(abs, { throwIfNoEntry: false });
    if (!st?.isFile()) return 'MISSING';
    return sourceHash(abs);
  };
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) {
      if (c.disabled) continue;
      if (c.src && !Object.hasOwn(fileHashes, c.src)) {
        const h = await hashProjectFile(c.src);
        fileHashes[c.src] = h;
        if (c.type === 'scene' && c.src.toLowerCase().endsWith('.html')) {
          if (h === 'MISSING' || h === 'OUTSIDE') {
            sceneResHashes[c.src] = { _self: h };
          } else {
            try {
              const abs = path.resolve(root, c.src);
              sceneResHashes[c.src] = collectSceneResourceHashes(abs, fs.readFileSync(abs, 'utf8'), root);
            } catch {
              sceneResHashes[c.src] = { _self: 'UNREADABLE' };
            }
          }
        }
      }
      if (c.filter?.lutPath && !Object.hasOwn(fileHashes, c.filter.lutPath)) {
        fileHashes[c.filter.lutPath] = await hashProjectFile(c.filter.lutPath);
      }
    }
  }
  const sortedFileHashes = Object.fromEntries(Object.entries(fileHashes).sort(([a], [b]) => a.localeCompare(b)));
  const sortedSceneRes = Object.fromEntries(Object.entries(sceneResHashes).sort(([a], [b]) => a.localeCompare(b)));
  return shortId(
    'wch',
    PREVIEW_ALGO_VERSION,
    doc.width,
    doc.height,
    doc.fps,
    doc.customCss,
    doc.tracks,
    sortedFileHashes,
    sortedSceneRes,
  );
}

export async function watch(v: Vault, doc: ProjectDocument, key: string) {
  const contentHash = await computeWatchContentHash(v.project, doc);
  const file = 'exports/' + shortId('watch', key, contentHash) + '.mp4';
  const abs = path.join(v.project, file);
  const height = 480,
    width = Math.max(2, 2 * Math.round((240 * doc.width) / doc.height));
  let timings;
  if (!fs.existsSync(abs)) {
    const r = await renderProjectToMp4(v.project, doc, {
      width,
      height,
      fps: Math.min(15, doc.fps),
      crf: 28,
      fastPreview: true,
      preferProxy: true,
      useBlockCache: true,
    });
    timings = r.timings;
    if (!fs.existsSync(abs)) fs.renameSync(r.outputPath, abs);
  } else {
    timings = {
      openAndValidateMs: 0,
      probeMs: 0,
      cacheCheckMs: 1,
      encodeMs: 0,
      concatMs: 0,
      totalMs: 1,
      cacheHits: 1,
      cacheMisses: 0,
      usedProxies: 0,
    };
  }
  return { file, contentHash, timings, issues: runTechniqueAudit(doc, readShots(v), { intentAware: true }) };
}
export type Review = { draft: EditPlan; file: string; issues: ReturnType<typeof runTechniqueAudit> };
export async function evidenceForDirector(
  v: Vault,
  review?: Review,
): Promise<{ image?: CloudInput['image']; mapping?: unknown }> {
  const caps = provider().capabilities;
  if (review) {
    const file = v.source(review.file);
    if (caps.video && fs.statSync(file).size <= 13_500_000)
      return {
        image: {
          bytes: fs.readFileSync(file),
          mime: 'video/mp4',
          width: 854,
          height: 480,
          seconds: (await probeMediaMetadata(file)).duration,
        },
      };
    if (caps.vision) {
      const sheet = await generateContactSheet(file, { grid: 4, cacheDir: path.join(v.root, 'watch') });
      return {
        image: {
          bytes: fs.readFileSync(sheet.imagePath),
          mime: 'image/jpeg',
          width: sheet.width,
          height: sheet.height,
        },
      };
    }
    return {};
  }
  if (!caps.video) return {};
  const assets = manifest(v).assets.filter((a) => a.meta.hasVideo && !a.meta.image);
  const long = assets.reduce((n, a) => n + a.durationMs, 0) > 600000;
  const rows = readShots(v),
    sources: ProxySource[] = [];
  for (const a of assets) {
    const selected = rows.filter((s) => s.assetId === a.assetId);
    if (!selected.length || selected.some((s) => s.excluded)) continue;
    if (long) {
      const highlights = selected.filter((s) => s.status === 'confirmed' && s.bestRange);
      if (!highlights.length) continue;
      const file = await currentSource(v, a);
      for (const s of highlights) {
        const { startMs, endMs } = s.bestRange!;
        const durationMs = Math.min(12000, endMs - startMs);
        if (durationMs >= 250 && sources.length < 24)
          sources.push({ file, id: s.shotId, startMs, durationMs, hasAudio: a.meta.hasAudio });
      }
      continue;
    }
    sources.push({
      file: await currentSource(v, a),
      id: a.assetId,
      durationMs: a.durationMs,
      hasAudio: a.meta.hasAudio,
    });
  }
  if (!sources.length || sources.length > 48) return {};
  const file = path.join(v.root, shortId('av', sources) + '.mp4');
  const { index, seconds } = await reviewProxy(sources, file);
  if (fs.statSync(file).size > 13_500_000) return {};
  return {
    image: { bytes: fs.readFileSync(file), mime: 'video/mp4', width: 854, height: 480, seconds },
    mapping: index,
  };
}
