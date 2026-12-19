import fs from 'node:fs';
import { getProjectDuration, type ProjectDocument } from '@vlogcut/core';
import { type StyleSettings } from '@vlogcut/core/intelligence';
import { detectScenesAndSilence, probeMediaMetadata } from '@vlogcut/media';
import { project, getStyle, type Profile } from './plans.js';
import { shortId, Vault } from './vault.js';
import { readShots } from './library.js';
function distribution(lengths: number[]) {
  const sorted = [...lengths].sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) throw Error('没有可提取的镜头');
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  return {
    count: n,
    mean,
    median: (sorted[Math.floor(n / 2)] + sorted[Math.ceil(n / 2) - 1]) / 2,
    variance: sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / n,
    histogram: [
      sorted.filter((x) => x < 2).length,
      sorted.filter((x) => x >= 2 && x < 6).length,
      sorted.filter((x) => x >= 6 && x < 15).length,
      sorted.filter((x) => x >= 15).length,
    ],
  };
}
export function extractProjectStyle(doc: ProjectDocument) {
  const clips = doc.tracks.filter((t) => !t.hidden).flatMap((t) => t.clips.filter((c) => !c.disabled));
  const visual = clips.filter((c) => c.type === 'video' || c.type === 'image').sort((a, b) => a.at - b.at),
    stats = distribution(visual.map((c) => c.duration)),
    total = getProjectDuration(doc);
  const captions = clips.filter((c) => c.type === 'subtitle');
  const transitions = visual.filter(
    (c) =>
      (c.transitionIn?.type && c.transitionIn.type !== 'none') ||
      (c.transitionOut?.type && c.transitionOut.type !== 'none'),
  ).length;
  const ratio = (items: typeof clips) => Math.min(1, items.reduce((n, c) => n + c.duration, 0) / total);
  const points = [
    ...new Set([0, ...(doc.markers ?? []).map((m) => m.time).filter((t) => t < total), total]),
  ].sort((a, b) => a - b);
  const chapterDensity = points
    .slice(1)
    .map((end, i) => (visual.filter((c) => c.at >= points[i] && c.at < end).length * 60) / (end - points[i]));
  const grades = Object.create(null) as Record<string, number>;
  for (const c of visual) grades[c.filter.presetId] = (grades[c.filter.presetId] ?? 0) + 1;
  const settings: StyleSettings = {
    medianSec: stats.median,
    naturalSoundRatio: ratio(visual.filter((c) => c.type === 'video' && !c.muted && c.volume > 0)),
    subtitleDensity: ratio(captions),
  };
  return {
    settings,
    metrics: {
      ...stats,
      chapterDensity,
      opening: visual[0].duration,
      endingSpace: total - Math.max(...visual.map((c) => c.at + c.duration)),
      hardCutRatio: 1 - transitions / visual.length,
      transitionRate: transitions / visual.length,
      captionFont: captions[0]?.text?.fontSize,
      captionTop: captions[0]?.transform.top,
      grades,
      brollDensity: ratio(doc.tracks.filter((t) => t.kind === 'overlay').flatMap((t) => t.clips)),
      musicRatio: ratio(clips.filter((c) => c.audioEq === 'auto-duck')),
      voiceRatio: ratio(clips.filter((c) => c.audioEq === 'clear-voice' || c.audioEq === 'podcast')),
      sfx: [...new Set(clips.filter((c) => c.src?.includes('sfx_')).map((c) => c.src))],
      note: '原声为未静音的视频时长比例，音乐和人声为按工程路由估计；仅代表轨道参数',
    },
  };
}
export function saveStyle(
  v: Vault,
  name: string,
  settings: StyleSettings,
  source: string,
  metrics?: unknown,
  styleId?: string,
  feedback?: Record<string, number>,
) {
  const id = styleId ?? shortId('style', name);
  const data = {
    id,
    name,
    settings,
    source,
    metrics,
    feedback,
    revision: shortId('r', name, settings, source, metrics, feedback),
  };
  v.put('styles/' + id, data);
  return data;
}
export async function extractStyle(v: Vault, name: string, reference?: string) {
  if (reference) {
    const file = v.source(reference);
    const m = await probeMediaMetadata(file);
    const cuts = await detectScenesAndSilence(file);
    const boundaries = [0, ...cuts.sceneCuts, m.duration];
    const stats = distribution(boundaries.slice(1).map((t, i) => t - boundaries[i]));
    return saveStyle(v, name, { medianSec: stats.median }, 'reference-estimated', {
      ...stats,
      note: '仅按视觉切点估算，无法反推轨道与调色参数',
    });
  }
  const { settings, metrics } = extractProjectStyle(project(v).doc);
  const scales = readShots(v)
    .filter((s) => s.status === 'confirmed' && s.shotScale)
    .map((s) => s.shotScale);
  return saveStyle(v, name, settings, 'project', { ...metrics, libraryShotScales: scales });
}
export function feedback(
  v: Vault,
  styleId: string,
  action: 'faster' | 'slower' | 'more-original' | 'less-music',
  accepted: boolean,
) {
  const profile = getStyle(v, styleId)!;
  const memory = profile.feedback ?? {};
  const key = (accepted ? 'accepted:' : 'rejected:') + action;
  memory[key] = (memory[key] ?? 0) + 1;
  const field =
    action === 'more-original' ? 'naturalSoundRatio' : action === 'less-music' ? 'musicIntensity' : 'rhythm';
  const sign = (accepted ? 1 : -1) * (['slower', 'less-music'].includes(action) ? -1 : 1);
  const settings = {
    ...profile.settings,
    [field]: Math.max(0, Math.min(1, (profile.settings[field] ?? 0.5) + sign * 0.05)),
  };
  return saveStyle(v, profile.name, settings, profile.source, profile.metrics, styleId, memory);
}

import {
  createStyleDnaProfile,
  resolveEffectiveStyle,
  type StyleDnaProfile,
} from '@vlogcut/core/intelligence';
import { parseFilmHtml } from '@vlogcut/core';
import path from 'node:path';

export function getStyleDnaConfig(v: Vault) {
  return v.get<{ enabled: boolean; authorizedProjects: string[]; activeProfileId?: string }>(
    'style-dna-config',
    { enabled: true, authorizedProjects: [v.id] },
  );
}

export function setStyleLearningEnabled(v: Vault, enabled: boolean, authorizedProjects?: string[]) {
  const prev = getStyleDnaConfig(v);
  const next = {
    ...prev,
    enabled,
    ...(authorizedProjects ? { authorizedProjects: [...new Set(authorizedProjects)] } : {}),
  };
  v.put('style-dna-config', next);
  return next;
}

export function getStyleDna(v: Vault, styleId: string, genre = 'daily-lifestyle') {
  const p = getStyle(v, styleId)!;
  const dna = v.get<StyleDnaProfile | null>('style-dna/' + styleId, null) ??
    createStyleDnaProfile({
      id: p.id,
      name: p.name,
      revision: p.revision,
      source: p.source,
      settings: p.settings,
      metrics: (p.metrics as Record<string, unknown>) ?? undefined,
      feedback: p.feedback,
      authorizedProjectIds: [v.id],
    });
  return {
    dna,
    effectiveForGenre: resolveEffectiveStyle(dna, genre),
    learningConfig: getStyleDnaConfig(v),
  };
}

export async function extractAuthorizedProjectsStyle(
  v: Vault,
  name: string,
  authorizedProjectIds: string[],
) {
  const cfg = getStyleDnaConfig(v);
  if (!cfg.enabled) throw Error('个人风格学习已关闭');
  const allSettings: StyleSettings[] = [];
  const analyzed: string[] = [];
  for (const pid of authorizedProjectIds) {
    const filmPath = v.store.resolveSafeProjectFile(pid, 'film.html');
    if (!fs.existsSync(filmPath)) continue;
    const doc = parseFilmHtml(fs.readFileSync(filmPath, 'utf8'), { id: pid });
    try {
      const { settings } = extractProjectStyle(doc);
      allSettings.push(settings);
      analyzed.push(pid);
    } catch {
      /* 空工程跳过 */
    }
  }
  if (!allSettings.length) throw Error('所选授权工程暂无可分析镜头');
  const avg = (key: keyof StyleSettings) => {
    const vals = allSettings.map((s) => s[key]).filter((x): x is number => typeof x === 'number');
    return vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4)) : undefined;
  };
  const merged: StyleSettings = {
    medianSec: avg('medianSec'),
    naturalSoundRatio: avg('naturalSoundRatio'),
    subtitleDensity: avg('subtitleDensity'),
    rhythm: avg('rhythm'),
    musicIntensity: avg('musicIntensity'),
  };
  const saved = saveStyle(v, name, merged, 'cross-project-authorized', {
    analyzedProjects: analyzed,
    evidenceCount: analyzed.length,
  });
  const dna = createStyleDnaProfile({
    id: saved.id,
    name: saved.name,
    revision: saved.revision,
    source: saved.source,
    settings: merged,
    authorizedProjectIds: analyzed,
  });
  v.put('style-dna/' + saved.id, dna);
  return { profile: saved, dna };
}

export function rejectTechniqueInStyle(v: Vault, styleId: string, technique: string, reason?: string) {
  const { dna } = getStyleDna(v, styleId);
  const prev = dna.rejectedTechniques[technique] ?? { count: 0, updatedAt: 0 };
  dna.rejectedTechniques[technique] = {
    count: prev.count + 1,
    lastReason: reason,
    updatedAt: Date.now(),
  };
  dna.updatedAt = Date.now();
  v.put('style-dna/' + styleId, dna);
  return dna;
}

export function importStyleDna(v: Vault, payload: StyleDnaProfile) {
  const saved = saveStyle(
    v,
    payload.name,
    payload.settings,
    'imported',
    payload.metrics,
    payload.id || undefined,
    payload.feedback,
  );
  v.put('style-dna/' + saved.id, { ...payload, id: saved.id, revision: saved.revision, updatedAt: Date.now() });
  return saved;
}
