export interface DuckingEnvelopePoint {
  timeMs: number;
  gain: number;
  reason: 'pre_duck' | 'speech_hold' | 'release' | 'pause';
}

export function buildDialogueDuckingEnvelope(
  dialogueRanges: Array<{ startMs: number; endMs: number }>,
  options: { preDuckMs?: number; releaseMs?: number; duckGain?: number } = {},
): DuckingEnvelopePoint[] {
  const preDuckMs = options.preDuckMs ?? 180;
  const releaseMs = options.releaseMs ?? 420;
  const duckGain = options.duckGain ?? 0.22;

  const sorted = [...dialogueRanges].sort((a, b) => a.startMs - b.startMs);
  const merged: Array<{ startMs: number; endMs: number }> = [];
  for (const r of sorted) {
    const prev = merged.at(-1);
    if (prev && r.startMs <= prev.endMs + releaseMs) {
      prev.endMs = Math.max(prev.endMs, r.endMs);
    } else {
      merged.push({ ...r });
    }
  }

  const points: DuckingEnvelopePoint[] = [];
  for (const r of merged) {
    points.push({ timeMs: Math.max(0, r.startMs - preDuckMs), gain: 1, reason: 'pre_duck' });
    points.push({ timeMs: r.startMs, gain: duckGain, reason: 'speech_hold' });
    points.push({ timeMs: r.endMs, gain: duckGain, reason: 'speech_hold' });
    points.push({ timeMs: r.endMs + releaseMs, gain: 1, reason: 'release' });
  }
  return points;
}
