import type { ShotIntentPlan, ShotRecord } from '../intelligence/contracts.js';
import { evaluateTransitionContinuity } from './continuity.js';
import { scoreMatchCut } from './match-cut.js';
import { findRelatedShots } from './shot-graph.js';

export interface SequenceSuggestion {
  shotId: string;
  score: number;
  recommendedRange?: { startMs: number; endMs: number };
  reasons: string[];
  risks: string[];
  evidenceIds: string[];
}

export function suggestNextShots(
  shots: ShotRecord[],
  options: {
    afterShotId?: string;
    beforeShotId?: string;
    intent?: string;
    excludeShotIds?: string[];
    limit?: number;
  },
): SequenceSuggestion[] {
  const excluded = new Set(options.excludeShotIds ?? []);
  const anchorId = options.afterShotId ?? options.beforeShotId;
  const limit = options.limit ?? 5;
  const anchor = anchorId ? shots.find((s) => s.shotId === anchorId) : undefined;
  if (anchorId && !anchor) throw Error('镜头不存在：' + anchorId);

  const intentText = (options.intent ?? '').toLowerCase();
  const intentTokens = intentText
    .split(/[\s,，。、/]+/)
    .filter((t) => t.length >= 2);

  if (anchor) {
    const related = findRelatedShots(shots, anchor.shotId, { limit: 24 }).filter(
      (r) => !excluded.has(r.shotId),
    );
    const results: SequenceSuggestion[] = related.map((r) => {
      const match = scoreMatchCut(anchor, r.shot);
      const continuity = evaluateTransitionContinuity(anchor, r.shot);
      const warnings = continuity.filter((c) => c.severity === 'WARNING');
      const desc = [
        r.shot.description,
        r.shot.scene,
        ...(r.shot.subjects ?? []),
        ...(r.shot.actions ?? []),
        ...(r.shot.tags ?? []),
        r.shot.shotScale,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const intentBoost = intentTokens.filter((t) => desc.includes(t)).length * 0.35;
      const range = r.shot.bestRange ?? r.shot.bestActionRange ?? r.shot.bestMotionRange ?? r.shot.bestStableRange;
      return {
        shotId: r.shotId,
        score: Number((r.score + match.score * 0.4 + intentBoost - warnings.length * 0.3).toFixed(3)),
        recommendedRange: range ?? { startMs: r.shot.startMs, endMs: r.shot.endMs },
        reasons: [
          ...new Set([
            ...r.relations.flatMap((e) => e.reasons),
            ...match.reasons,
            ...(intentBoost > 0 ? ['匹配当前创作意图关键词'] : []),
          ]),
        ],
        risks: [
          ...new Set([
            ...r.relations.flatMap((e) => e.risks),
            ...warnings.map((w) => w.message),
            ...(r.shot.status !== 'confirmed' ? ['镜头语义尚未最终确认，请查看视觉证据'] : []),
          ]),
        ],
        evidenceIds: (r.shot.evidence ?? []).map((e) => e.id).slice(0, 4),
      };
    });

    // Ensure at least non-anchor candidates if graph edges were sparse
    if (results.length < limit) {
      for (const s of shots) {
        if (
          s.shotId === anchor.shotId ||
          excluded.has(s.shotId) ||
          s.kind === 'audio' ||
          s.excluded ||
          results.some((x) => x.shotId === s.shotId)
        )
          continue;
        const range = s.bestRange ?? s.bestActionRange ?? s.bestMotionRange ?? s.bestStableRange;
        results.push({
          shotId: s.shotId,
          score: Number((s.technicalScore * 0.5).toFixed(3)),
          recommendedRange: range ?? { startMs: s.startMs, endMs: s.endMs },
          reasons: ['可用候选镜头，可作为节奏转换或独立段落'],
          risks: s.status !== 'confirmed' ? ['镜头语义尚未最终确认，请查看视觉证据'] : [],
          evidenceIds: (s.evidence ?? []).map((e) => e.id).slice(0, 4),
        });
        if (results.length >= limit * 2) break;
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  return shots
    .filter((s) => s.kind !== 'audio' && !s.excluded && !excluded.has(s.shotId))
    .slice(0, limit)
    .map((s) => ({
      shotId: s.shotId,
      score: Number(s.technicalScore.toFixed(3)),
      recommendedRange: s.bestRange ?? s.bestActionRange ?? s.bestStableRange ?? { startMs: s.startMs, endMs: s.endMs },
      reasons: ['按可用性与技术质量推荐'],
      risks: s.status !== 'confirmed' ? ['镜头语义尚未最终确认'] : [],
      evidenceIds: (s.evidence ?? []).map((e) => e.id).slice(0, 4),
    }));
}

export function validateShotSequence(
  shots: ShotRecord[],
  shotIds: string[],
  styles: Record<string, ShotIntentPlan> = {},
) {
  const byId = new Map(shots.map((s) => [s.shotId, s]));
  const findings = [];
  const missing: string[] = [];
  for (let i = 0; i < shotIds.length; i++) {
    const cur = byId.get(shotIds[i]);
    if (!cur) {
      missing.push(shotIds[i]);
      continue;
    }
    if (i > 0) {
      const prev = byId.get(shotIds[i - 1]);
      if (prev) {
        findings.push(
          ...evaluateTransitionContinuity(prev, cur, {
            fromStyle: styles[prev.shotId],
            toStyle: styles[cur.shotId],
          }),
        );
      }
    }
  }
  return {
    valid: missing.length === 0 && !findings.some((f) => f.severity === 'WARNING'),
    missingShotIds: missing,
    findings,
  };
}
