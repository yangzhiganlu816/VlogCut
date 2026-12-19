import type { MomentCandidate, ShotRecord, TimeRange } from '@vlogcut/core/intelligence';

export function rankUsableRanges(shot: ShotRecord, intent?: string): MomentCandidate[] {
  const candidates: MomentCandidate[] = [...(shot.moments ?? [])];
  if (shot.userProtectedRange) {
    candidates.push({
      kind: 'user_protected',
      ...shot.userProtectedRange,
      score: 1,
      reason: '用户保护区间',
    });
  }
  if (shot.bestDialogueRange) {
    candidates.push({
      kind: 'dialogue',
      ...shot.bestDialogueRange,
      score: 0.95,
      reason: '完整对白区间',
    });
  }

  return candidates.sort((a, b) => {
    const boost = (m: MomentCandidate) => {
      if (!intent) return 0;
      if ((intent === 'highlight_action' || intent === 'accelerate_pace') && (m.kind === 'action' || m.kind === 'motion'))
        return 0.25;
      if ((intent === 'establish_place' || intent === 'breathing_room') && (m.kind === 'opening' || m.kind === 'stable'))
        return 0.2;
      if (intent === 'closing_reflection' && m.kind === 'closing') return 0.25;
      if ((intent === 'preserve_authenticity' || intent === 'emotional_pause') && (m.kind === 'audio' || m.kind === 'dialogue'))
        return 0.25;
      return 0;
    };
    return b.score + boost(b) - (a.score + boost(a));
  });
}

export function selectSafeTrimRange(
  shot: ShotRecord,
  desiredDurationMs: number,
  intent?: string,
): TimeRange {
  const ranked = rankUsableRanges(shot, intent);
  const top = ranked[0];
  if (!top) {
    const end = Math.min(shot.endMs, shot.startMs + Math.max(100, desiredDurationMs));
    return { startMs: shot.startMs, endMs: end };
  }
  const topLen = top.endMs - top.startMs;
  if (topLen >= desiredDurationMs) {
    const mid = (top.startMs + top.endMs) / 2;
    const startMs = Math.max(shot.startMs, Math.min(shot.endMs - desiredDurationMs, Math.round(mid - desiredDurationMs / 2)));
    return { startMs, endMs: startMs + desiredDurationMs };
  }
  const pad = desiredDurationMs - topLen;
  const startMs = Math.max(shot.startMs, top.startMs - Math.floor(pad / 2));
  const endMs = Math.min(shot.endMs, startMs + desiredDurationMs);
  return { startMs: Math.max(shot.startMs, endMs - desiredDurationMs), endMs };
}
