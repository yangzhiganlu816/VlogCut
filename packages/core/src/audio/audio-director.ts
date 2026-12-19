import type { ProjectDocument } from '../types.js';
import type { Segment, ShotRecord } from '../intelligence/contracts.js';

export type AudioRole = 'Dialogue' | 'Voiceover' | 'Music' | 'Ambience' | 'Foley' | 'SFX';

export interface AudioSummaryWindow {
  startMs: number;
  endMs: number;
  role: AudioRole;
  shotId?: string;
  clipId?: string;
  rmsDb?: number;
  peakDb?: number;
  note: string;
}

export interface AudioTimelineSummary {
  dialogueRanges: AudioSummaryWindow[];
  highValueAmbience: AudioSummaryWindow[];
  musicEntryPointsMs: number[];
  musicPauseRanges: Array<{ startMs: number; endMs: number; reason: string }>;
  musicDialogueConflicts: Array<{ startMs: number; endMs: number; clipId: string; note: string }>;
  recommendedBreathingRooms: Array<{ startMs: number; endMs: number; reason: string }>;
}

const ms = (s: number) => Math.round(s * 1000);

export function summarizeProjectAudio(
  doc: ProjectDocument,
  shots: ShotRecord[] = [],
  segments: Segment[] = [],
): AudioTimelineSummary {
  const shotBySrc = new Map<string, ShotRecord[]>();
  for (const s of shots) {
    const list = shotBySrc.get(s.sourcePath) ?? [];
    list.push(s);
    shotBySrc.set(s.sourcePath, list);
  }

  const dialogueRanges: AudioSummaryWindow[] = [];
  const highValueAmbience: AudioSummaryWindow[] = [];
  const musicRanges: Array<{ startMs: number; endMs: number; clipId: string }> = [];
  const breathingRooms: Array<{ startMs: number; endMs: number; reason: string }> = [];

  for (const t of doc.tracks) {
    if (t.hidden || t.muted) continue;
    for (const c of t.clips) {
      if (c.disabled || c.muted || c.volume <= 0) continue;
      const startMs = ms(c.at);
      const endMs = ms(c.at + c.duration);
      if (c.type === 'audio' && (c.audioEq === 'auto-duck' || t.name.includes('Music'))) {
        musicRanges.push({ startMs, endMs, clipId: c.id });
        continue;
      }
      const matchShot = c.src
        ? shotBySrc.get(c.src)?.find((s) => s.startMs <= ms(c.inPoint) && s.endMs > ms(c.inPoint))
        : undefined;
      const hasDialogueSeg =
        matchShot && segments.some((seg) => seg.assetId === matchShot.assetId && seg.endMs > ms(c.inPoint) && seg.startMs < ms(c.outPoint));

      if (c.audioEq === 'clear-voice' || c.audioEq === 'podcast' || hasDialogueSeg || matchShot?.audioRole === 'dialogue') {
        dialogueRanges.push({
          startMs,
          endMs,
          role: matchShot?.audioRole === 'voiceover' ? 'Voiceover' : 'Dialogue',
          shotId: matchShot?.shotId,
          clipId: c.id,
          rmsDb: matchShot?.audioFeatures.rmsDb,
          peakDb: matchShot?.audioFeatures.peakDb,
          note: '对白优先区间，音乐应预压低并延迟恢复',
        });
      } else if (matchShot && matchShot.audioFeatures.state !== 'none' && (matchShot.audioFeatures.rmsDb ?? -60) > -38) {
        highValueAmbience.push({
          startMs,
          endMs,
          role: 'Ambience',
          shotId: matchShot.shotId,
          clipId: c.id,
          rmsDb: matchShot.audioFeatures.rmsDb,
          peakDb: matchShot.audioFeatures.peakDb,
          note: `有效环境声/现场声 (${matchShot.audioFeatures.rmsDb?.toFixed(1) ?? '?'} dBFS)`,
        });
      }
    }
  }

  const musicDialogueConflicts: AudioTimelineSummary['musicDialogueConflicts'] = [];
  const musicPauseRanges: AudioTimelineSummary['musicPauseRanges'] = [];
  for (const d of dialogueRanges) {
    for (const m of musicRanges) {
      const ovStart = Math.max(d.startMs, m.startMs);
      const ovEnd = Math.min(d.endMs, m.endMs);
      if (ovEnd > ovStart) {
        musicDialogueConflicts.push({
          startMs: ovStart,
          endMs: ovEnd,
          clipId: m.clipId,
          note: '音乐与对白重叠，建议触发对白前 150ms 压低音乐',
        });
      }
    }
    musicPauseRanges.push({
      startMs: Math.max(0, d.startMs - 200),
      endMs: d.endMs + 250,
      reason: '保护对白清晰度',
    });
  }

  for (const amb of highValueAmbience) {
    if (!dialogueRanges.some((d) => d.startMs < amb.endMs && d.endMs > amb.startMs) && amb.endMs - amb.startMs >= 1500) {
      breathingRooms.push({
        startMs: amb.startMs,
        endMs: amb.endMs,
        reason: '适合保留自然环境声留白',
      });
    }
  }

  const musicEntryPointsMs = [0];
  for (const d of dialogueRanges) {
    if (d.endMs + 300 > 0) musicEntryPointsMs.push(d.endMs + 300);
  }

  return {
    dialogueRanges,
    highValueAmbience,
    musicEntryPointsMs: [...new Set(musicEntryPointsMs)].sort((a, b) => a - b).slice(0, 12),
    musicPauseRanges,
    musicDialogueConflicts,
    recommendedBreathingRooms: breathingRooms.slice(0, 8),
  };
}
