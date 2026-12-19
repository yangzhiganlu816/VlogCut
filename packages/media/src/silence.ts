import type { SilenceInterval } from '@vlogcut/core';
import { execBinary, getFfmpegPath } from './ffmpeg.js';

export interface DetectSilenceOptions {
  noiseDb?: number;
  minDuration?: number;
}

export async function detectSilences(
  filePath: string,
  options: DetectSilenceOptions = {}
): Promise<SilenceInterval[]> {
  const noiseDb = options.noiseDb ?? -32;
  const minDuration = options.minDuration ?? 0.45;

  const res = await execBinary(getFfmpegPath(), [
    '-i',
    filePath,
    '-af',
    `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
    '-f',
    'null',
    '-',
  ]);

  const silences: SilenceInterval[] = [];
  let currentStart: number | null = null;

  for (const line of res.stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      currentStart = Number.parseFloat(startMatch[1]);
      continue;
    }
    const endMatch = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
    if (endMatch) {
      const end = Number.parseFloat(endMatch[1]);
      const duration = Number.parseFloat(endMatch[2]);
      const start = currentStart ?? Math.max(0, end - duration);
      silences.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        duration: Number(duration.toFixed(3)),
      });
      currentStart = null;
    }
  }

  return silences;
}

export function computeSpeechSegments(
  totalDuration: number,
  silences: SilenceInterval[],
  options: { padding?: number; minSpeech?: number; inPoint?: number; outPoint?: number } = {}
): Array<{ start: number; end: number }> {
  const padding = options.padding ?? 0.08;
  const minSpeech = options.minSpeech ?? 0.18;
  const startBound = options.inPoint ?? 0;
  const endBound = options.outPoint ?? totalDuration;

  if (silences.length === 0) {
    return [{ start: startBound, end: endBound }];
  }

  const sorted = [...silences].sort((a, b) => a.start - b.start);
  const segments: Array<{ start: number; end: number }> = [];
  let cursor = startBound;

  for (const s of sorted) {
    const segStart = cursor;
    const segEnd = Math.min(endBound, s.start + padding);
    if (segEnd - segStart >= minSpeech) {
      segments.push({
        start: Number(segStart.toFixed(3)),
        end: Number(segEnd.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, s.end - padding);
  }

  if (endBound - cursor >= minSpeech) {
    segments.push({
      start: Number(cursor.toFixed(3)),
      end: Number(endBound.toFixed(3)),
    });
  }

  if (segments.length === 0) {
    return [{ start: startBound, end: endBound }];
  }

  return segments;
}
