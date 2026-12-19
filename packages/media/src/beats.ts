import { execBinary, getFfmpegPath } from './ffmpeg.js';

export interface BeatDetectionResult {
  bpm: number;
  beats: number[];
}

/**
 * Lightweight PCM energy-flux beat detector using ffmpeg-static (no native bindings needed).
 */
export async function detectBeats(
  filePath: string,
  options: { minInterval?: number; sensitivity?: number } = {}
): Promise<BeatDetectionResult> {
  const minInterval = options.minInterval ?? 0.35;
  const sensitivity = options.sensitivity ?? 1.32;
  const sampleRate = 8000;
  const frameSize = 400; // 50ms per energy bucket

  const energies:number[]=[]; let tail:Buffer=Buffer.alloc(0);
  const res = await execBinary(getFfmpegPath(), [
    '-v',
    'error',
    '-i',
    filePath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-f',
    's16le',
    'pipe:1',
  ], {consumeStdout(chunk){
    const data=tail.length?Buffer.concat([tail,chunk]):chunk;let offset=0;
    for(;offset+frameSize*2<=data.length;offset+=frameSize*2){let sum=0;
      for(let j=0;j<frameSize;j++)sum+=(data.readInt16LE(offset+2*j)/32768)**2;
      energies.push(Math.sqrt(sum/frameSize));
    }
    tail=data.subarray(offset);
  }});
  if(res.code!==0||energies.length<2)return {bpm:0,beats:[]};

  const beats: number[] = [];
  const win = 16; // ~0.8s local average window
  let lastBeatTime = -minInterval;

  for (let i = 1; i < energies.length - 1; i++) {
    const start = Math.max(0, i - win);
    const end = Math.min(energies.length, i + win);
    let avg = 0;
    for (let j = start; j < end; j++) avg += energies[j];
    avg /= Math.max(1, end - start);

    const cur = energies[i];
    if (cur > avg * sensitivity && cur > 0.02 && cur >= energies[i - 1] && cur >= energies[i + 1]) {
      const timeSec = Number(((i * frameSize) / sampleRate).toFixed(3));
      if (timeSec - lastBeatTime >= minInterval) {
        beats.push(timeSec);
        lastBeatTime = timeSec;
      }
    }
  }

  // Estimate BPM from median inter-beat interval
  let bpm = 0;
  if (beats.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < beats.length; i++) {
      const d = beats[i] - beats[i - 1];
      if (d >= 0.25 && d <= 1.5) diffs.push(d);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      const median = diffs[Math.floor(diffs.length / 2)];
      bpm = Math.round(Math.min(200, Math.max(60, 60 / median)));
    }
  }

  return { bpm, beats };
}
