import { pathToFileURL } from 'node:url';
import { exportTimelineToOtio, type ReviewNote } from '@vlogcut/core';
import { compilePlan, type Decision } from '@vlogcut/core/intelligence';
import { getPlan, project } from './plans.js';
import { readShots, manifest } from './library.js';
import { inspect } from './qa.js';
import { Vault } from './vault.js';
export async function otio(v: Vault) {
  const { doc, revision } = project(v),
    decisions = [];
  const ids = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  for (const key of v.keys('plans')) {
    if (![...ids].some((id) => id.startsWith(key + '-'))) continue;
    const p = getPlan(v, key);
    let rows = v.get<Decision[] | null>('decisions/' + key, null);
    let reconstructed = false;
    if (!rows) {
      try {
        rows = compilePlan({ ...doc, tracks: [] }, p, readShots(v), {
          music: manifest(v).assets.find((a) => a.assetId === p.brief.musicAssetId),
        }).decisions;
        reconstructed = true;
      } catch {
        rows = [];
      }
    }
    for (const d of rows)
      decisions.push({
        ...d,
        reason: (reconstructed ? '旧版计划重建 · ' : '') + d.reason,
        chapter: p.chapters.find((ch) => ch.id === d.chapterId)?.name,
      });
  }
  const notes = [...(await inspect(v, doc)), ...v.get<ReviewNote[]>('reviews/' + revision, [])];
  return exportTimelineToOtio(doc, { notes, decisions, resolve: (s) => pathToFileURL(v.source(s)).href });
}
