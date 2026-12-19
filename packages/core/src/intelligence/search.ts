import type { ShotRecord } from './contracts.js';
const diff = (a: string, b: string) => {
  let n = BigInt('0x' + a) ^ BigInt('0x' + b),
    d = 0;
  while (n && d <= 9) {
    d++;
    n &= n - 1n;
  }
  return d;
};
// 需要至少三个依序相近的指纹；单色帧不能提供足够证据。
export function related(a: ShotRecord, b: ShotRecord) {
  if (a.kind === 'audio' || b.kind === 'audio') return false;
  if (
    a.status === 'confirmed' &&
    b.status === 'confirmed' &&
    a.scene &&
    a.scene === b.scene &&
    a.actions?.some((v) => b.actions?.includes(v))
  )
    return '同场景动作';
  const x = a.fingerprints,
    y = b.fingerprints;
  if (Math.min(x.length, y.length) < 3) return false;
  let longest = 0,
    aligned = 0;
  for (let offset = 3 - y.length; offset <= x.length - 3; offset++) {
    let run = 0;
    for (let i = Math.max(0, offset); i < Math.min(x.length, y.length + offset); i++) {
      if (!/^(0+|f+)$/.test(x[i]) && diff(x[i], y[i - offset]) <= 8) run++;
      else run = 0;
      if (run && offset === 0) aligned++;
      longest = Math.max(longest, run);
    }
  }
  const comparable = Math.min(a.durationMs, b.durationMs) / Math.max(a.durationMs, b.durationMs) > 0.9;
  return comparable &&
    aligned >= Math.max(x.length, y.length) * 0.75 &&
    longest >= Math.max(3, Math.min(x.length, y.length) * 0.65)
    ? '连续画面近似'
    : longest >= 5
      ? '部分内容近似'
      : false;
}
export const preference = (s: ShotRecord) =>
  s.technicalScore * 0.38 +
  (s.uncertain ? 0 : (s.semanticScore ?? 0)) * 0.24 +
  (s.uncertain ? 0 : (s.storyScore ?? 0)) * 0.18 +
  (s.userPreferenceScore ?? 0) * 0.2;
export function rankTakes(shots: ShotRecord[]) {
  const groups = new Map<string, ShotRecord[]>(),
    buckets = new Map<string, ShotRecord[]>();
  for (const s of shots) {
    const keys = new Set<string>();
    if (s.scene) keys.add('scene:' + s.scene);
    for (const h of s.fingerprints) {
      if (/^(0+|f+)$/.test(h)) continue;
      for (let i = 0; i < 16; i += 4) keys.add(i + ':' + h.slice(i, i + 4));
    }
    const candidates = new Set<ShotRecord>();
    for (const key of keys) {
      const list = buckets.get(key) ?? [];
      for (const c of list) candidates.add(c);
      if (list.length < 48) list.push(s);
      buckets.set(key, list);
    }
    for (const c of candidates) {
      const why = related(s, c);
      if (!why) continue;
      if (why === '部分内容近似') {
        // 片头、片尾和字幕模板重合不意味着整条素材可替代。
        if (!s.partialMatchId) {
          s.partialMatchId = c.shotId;
          s.reasons.push('局部近似 ' + c.shotId + '，不参与自动排除');
        }
        continue;
      }
      const group = c.duplicateGroupId ?? 'd' + c.shotId.slice(1);
      c.duplicateGroupId = s.duplicateGroupId = group;
      const members = groups.get(group) ?? [c];
      members.push(s);
      groups.set(group, members);
      s.reasons.push(why);
      break;
    }
  }
  for (const members of groups.values())
    members
      .sort((a, b) => preference(b) - preference(a) || a.shotId.localeCompare(b.shotId))
      .forEach((s, i) => {
        s.bestTakeRank = i + 1;
        s.reasons.push(
          `候选 ${i + 1}/${members.length} · 技术 ${Math.round(s.technicalScore * 100)} · 语义 ${s.semanticScore ?? '未知'}`,
        );
      });
  return shots;
}
export function description(s: ShotRecord) {
  return [
    s.sourcePath,
    s.date,
    s.location,
    s.scene,
    s.description,
    s.shotScale,
    s.cameraMotion,
    s.audioRole,
    ...(s.subjects ?? []),
    ...(s.objects ?? []),
    ...(s.actions ?? []),
    ...(s.emotions ?? []),
    ...(s.tags ?? []),
    ...(s.recommendedUsage ?? []),
    ...(s.narrativeRole ?? []),
    ...(s.quality?.flags ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}
export function searchShots(rows: ShotRecord[], query: string) {
  const q = query.toLowerCase().trim();
  if (!q) return rows;
  const parts = q.split(/(?:找出|所有|适合|的|镜头|画面|和|我在|[,，、\s]+)/).filter(Boolean);
  const tokens = [
    ...new Set(
      parts.flatMap((p) =>
        p.length > 2 && /[\u4e00-\u9fff]/.test(p)
          ? Array.from({ length: p.length - 1 }, (_, i) => p.slice(i, i + 2))
          : [p],
      ),
    ),
  ];
  return rows
    .map((s) => {
      const text = description(s);
      return { s, score: tokens.filter((k) => text.includes(k)).length };
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.s);
}
