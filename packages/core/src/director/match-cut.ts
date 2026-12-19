import type { ShotRecord } from '../intelligence/contracts.js';
import { relateTwoShots } from './shot-graph.js';

export interface MatchCutCandidate {
  shotId: string;
  matchTypes: string[];
  score: number;
  reasons: string[];
}

export function scoreMatchCut(a: ShotRecord, b: ShotRecord): MatchCutCandidate {
  const edges = relateTwoShots(a, b);
  const matchEdges = edges.filter((e) =>
    ['MATCH_ACTION', 'MATCH_DIRECTION', 'MATCH_COMPOSITION', 'MATCH_COLOR', 'AUDIO_BRIDGE'].includes(e.relation),
  );
  const score = matchEdges.reduce((acc, e) => acc + e.weight, 0);
  return {
    shotId: b.shotId,
    matchTypes: matchEdges.map((e) => e.relation),
    score: Number(score.toFixed(3)),
    reasons: matchEdges.flatMap((e) => e.reasons),
  };
}
