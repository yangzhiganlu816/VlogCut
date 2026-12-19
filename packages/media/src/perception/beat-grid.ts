export function buildUniformBeatGrid(bpm: number, durationSec: number, offsetSec = 0): number[] {
  if (!Number.isFinite(bpm) || bpm <= 20 || bpm > 260) return [];
  const step = 60 / bpm;
  const grid: number[] = [];
  for (let t = Math.max(0, offsetSec); t <= durationSec; t += step) {
    grid.push(Number(t.toFixed(3)));
  }
  return grid;
}

export function snapTimeToBeatGrid(timeSec: number, beatGrid: number[], toleranceSec = 0.25): number {
  let best = timeSec;
  let bestDist = toleranceSec + 1e-6;
  for (const b of beatGrid) {
    const d = Math.abs(b - timeSec);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}
