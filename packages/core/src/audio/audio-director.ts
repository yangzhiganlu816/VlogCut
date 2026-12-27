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
      if (c.type !== 'audio' && c.type !== 'video') continue;
      const startMs = ms(c.at);
      const endMs = ms(c.at + c.duration);
      const trackAudioRole = trackRoleToAudioRole(t.role, t.name, c.audioEq);
      if (c.type === 'audio' && trackAudioRole === 'Music') {
        musicRanges.push({ startMs, endMs, clipId: c.id });
        continue;
      }
      const matchShot = c.src
        ? shotBySrc.get(c.src)?.find((s) => s.startMs <= ms(c.inPoint) && s.endMs > ms(c.inPoint))
        : undefined;
      const hasDialogueSeg =
        matchShot && segments.some((seg) => seg.assetId === matchShot.assetId && seg.endMs > ms(c.inPoint) && seg.startMs < ms(c.outPoint));

      const isDialogueOrVo =
        trackAudioRole === 'Dialogue' ||
        trackAudioRole === 'Voiceover' ||
        hasDialogueSeg ||
        matchShot?.audioRole === 'dialogue' ||
        matchShot?.audioRole === 'voiceover';

      if (isDialogueOrVo) {
        dialogueRanges.push({
          startMs,
          endMs,
          role: trackAudioRole === 'Voiceover' || matchShot?.audioRole === 'voiceover' ? 'Voiceover' : 'Dialogue',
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

export interface SoundDesignIssue {
  code: 'volume_jump' | 'music_dialogue_overlap' | 'silence_gap' | 'missing_ambience_bridge' | 'noise_floor_high' | 'tts_warning';
  severity: 'info' | 'warning';
  startMs: number;
  endMs?: number;
  clipIds: string[];
  message: string;
  suggestion: string;
}

export interface SoundDesignAnalysis {
  summary: AudioTimelineSummary;
  layers: Record<AudioRole, Array<{ trackId: string; clipId: string; startMs: number; endMs: number; volume: number }>>;
  duckingPlans: Array<{
    musicClipId: string;
    suggestedAutomation: Array<{ time: number; volume: number }>;
    reason: string;
  }>;
  bridges: Array<{
    fromClipId: string;
    toClipId: string;
    cutMs: number;
    kind: 'j_cut' | 'l_cut';
    overlapMs: number;
    reason: string;
  }>;
  loudnessTarget: { integratedLufs: number; truePeakDbtp: number; note: string };
  issues: SoundDesignIssue[];
  policyNote: string;
}

function trackRoleToAudioRole(role: string | undefined, trackName: string, eq: string | undefined): AudioRole {
  if (role === 'dialogue') return 'Dialogue';
  if (role === 'voiceover') return 'Voiceover';
  if (role === 'music') return 'Music';
  if (role === 'ambience') return 'Ambience';
  if (role === 'sfx') return 'SFX';
  if (role === 'foley') return 'Foley';
  if (eq === 'auto-duck' || eq === 'bgm-duck' || /music|bgm|配乐/i.test(trackName)) return 'Music';
  if (eq === 'clear-voice' || eq === 'podcast' || /dialogue|口播|对白/i.test(trackName)) return 'Dialogue';
  if (/voiceover|narration|旁白/i.test(trackName)) return 'Voiceover';
  if (/ambience|env|环境/i.test(trackName)) return 'Ambience';
  if (/sfx|effect|音效/i.test(trackName)) return 'SFX';
  return 'Foley';
}

export function analyzeSoundDesign(
  doc: ProjectDocument,
  shots: ShotRecord[] = [],
  segments: Segment[] = [],
  opts: { hasAuthorizedMusic?: boolean; targetLufs?: number; targetTruePeakDbtp?: number } = {},
): SoundDesignAnalysis {
  const summary = summarizeProjectAudio(doc, shots, segments);
  const layers: SoundDesignAnalysis['layers'] = {
    Dialogue: [],
    Voiceover: [],
    Music: [],
    Ambience: [],
    Foley: [],
    SFX: [],
  };
  const issues: SoundDesignIssue[] = [];
  const allAudioClips: Array<{ clipId: string; trackId: string; startMs: number; endMs: number; volume: number; role: AudioRole; name: string; src?: string }> = [];

  for (const t of doc.tracks) {
    if (t.hidden || t.muted) continue;
    for (const c of t.clips) {
      if (c.disabled || c.muted || c.volume <= 0) continue;
      if (c.type !== 'audio' && c.type !== 'video') continue;
      const role = trackRoleToAudioRole(t.role, t.name, c.audioEq);
      const startMs = ms(c.at);
      const endMs = ms(c.at + c.duration);
      layers[role].push({ trackId: t.id, clipId: c.id, startMs, endMs, volume: c.volume });
      allAudioClips.push({ clipId: c.id, trackId: t.id, startMs, endMs, volume: c.volume, role, name: c.name, src: c.src });
      if (/tts|synth|speech_api/i.test(`${c.name} ${c.src ?? ''}`)) {
        issues.push({
          code: 'tts_warning',
          severity: 'info',
          startMs,
          endMs,
          clipIds: [c.id],
          message: `检测到疑似合成旁白片段（${c.name}）。`,
          suggestion: '不要将机械 TTS 作为默认高质量交付；若用户未明确要求，优先保留真实原声。',
        });
      }
    }
  }

  // 检查同轨相邻片段音量突变（gain ratio > ~6 dB ≈ 2.0x）与长无声间隔
  const clipsByTrack = new Map<string, typeof allAudioClips>();
  for (const clip of allAudioClips) {
    const list = clipsByTrack.get(clip.trackId) ?? [];
    list.push(clip);
    clipsByTrack.set(clip.trackId, list);
  }
  for (const trackClips of clipsByTrack.values()) {
    const sorted = [...trackClips].sort((a, b) => a.startMs - b.startMs);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const gap = cur.startMs - prev.endMs;
      if (gap > 1500) {
        issues.push({
          code: 'silence_gap',
          severity: 'info',
          startMs: prev.endMs,
          endMs: cur.startMs,
          clipIds: [prev.clipId, cur.clipId],
          message: `同轨存在 ${gap}ms 无声间隔，确认是否为刻意留白。`,
          suggestion: '若需自然衔接，可用环境声底噪或 J/L-Cut 桥接；若为呼吸停顿则保持原样。',
        });
      }
      if (prev.volume > 0 && cur.volume > 0) {
        const dbDiff = Math.abs(20 * Math.log10(cur.volume / prev.volume));
        if (dbDiff >= 6) {
          issues.push({
            code: 'volume_jump',
            severity: 'warning',
            startMs: cur.startMs,
            clipIds: [prev.clipId, cur.clipId],
            message: `相邻片段增益跳变 ${dbDiff.toFixed(1)} dB（${prev.volume.toFixed(2)} → ${cur.volume.toFixed(2)}）。`,
            suggestion: '试听切点，必要时添加淡入淡出或平衡片段增益。',
          });
        }
      }
    }
  }

  // 音画冲突 -> 生成建议的关键帧自动避让包络（不自动写入时间轴）
  const duckingPlans: SoundDesignAnalysis['duckingPlans'] = [];
  for (const m of layers.Music) {
    const overlaps = [...layers.Dialogue, ...layers.Voiceover]
      .filter((d) => d.startMs < m.endMs && d.endMs > m.startMs)
      .sort((a, b) => a.startMs - b.startMs);
    if (!overlaps.length) continue;

    for (const d of overlaps) {
      issues.push({
        code: 'music_dialogue_overlap',
        severity: 'warning',
        startMs: Math.max(m.startMs, d.startMs),
        endMs: Math.min(m.endMs, d.endMs),
        clipIds: [m.clipId, d.clipId],
        message: '配乐与对白/旁白重叠，建议对白前 200ms 压低配乐并在结束后 400ms 恢复。',
        suggestion: '参考 duckingPlans 中的建议关键帧包络手动/确认后应用。',
      });
    }

    const mergedIntervals: Array<{ startMs: number; endMs: number }> = [];
    for (const r of overlaps) {
      const prev = mergedIntervals.at(-1);
      if (prev && r.startMs <= prev.endMs + 600) {
        prev.endMs = Math.max(prev.endMs, r.endMs);
      } else {
        mergedIntervals.push({ startMs: r.startMs, endMs: r.endMs });
      }
    }

    const rawPoints: Array<{ time: number; volume: number }> = [];
    const duckVol = Number(Math.max(0.08, m.volume * 0.28).toFixed(3));
    const clipStartSec = m.startMs / 1000;
    const clipEndSec = m.endMs / 1000;
    const clipDurSec = Math.max(0.1, clipEndSec - clipStartSec);
    const firstDs = mergedIntervals[0]
      ? Number(Math.max(0, mergedIntervals[0].startMs / 1000 - clipStartSec).toFixed(3))
      : 0;
    if (firstDs > 0) {
      rawPoints.push({ time: 0, volume: m.volume });
    }
    for (const r of mergedIntervals) {
      const ds = Math.max(0, r.startMs / 1000 - clipStartSec);
      const de = Math.min(clipDurSec, r.endMs / 1000 - clipStartSec);
      const preTime = Number(Math.max(0, ds - 0.2).toFixed(3));
      const dsTime = Number(ds.toFixed(3));
      const deTime = Number(de.toFixed(3));
      const postTime = Number(Math.min(clipDurSec, de + 0.4).toFixed(3));
      if (preTime > 0 && preTime < dsTime) {
        rawPoints.push({ time: preTime, volume: m.volume });
      }
      rawPoints.push({ time: dsTime, volume: duckVol });
      if (deTime > dsTime) {
        rawPoints.push({ time: deTime, volume: duckVol });
      }
      if (postTime > deTime) {
        rawPoints.push({ time: postTime, volume: m.volume });
      }
    }
    rawPoints.sort((a, b) => a.time - b.time);
    const suggestedAutomation: Array<{ time: number; volume: number }> = [];
    for (const p of rawPoints) {
      const prev = suggestedAutomation.at(-1);
      if (prev && prev.time === p.time) {
        // 同一时刻若存在过渡点重叠，保留压低后或最新的有效电平，确保时间戳严格递增
        prev.volume = Math.min(prev.volume, p.volume);
      } else {
        suggestedAutomation.push({ ...p });
      }
    }
    duckingPlans.push({
      musicClipId: m.clipId,
      suggestedAutomation,
      reason: `保护 ${overlaps.length} 段对白/旁白清晰度`,
    });
  }

  // 环境声音桥 / J-Cut & L-Cut 建议
  const bridges: SoundDesignAnalysis['bridges'] = [];
  const sceneAudio = [...layers.Ambience, ...layers.Foley].sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < sceneAudio.length; i++) {
    const prev = sceneAudio[i - 1];
    const cur = sceneAudio[i];
    if (Math.abs(cur.startMs - prev.endMs) <= 200 && cur.endMs - cur.startMs >= 1500) {
      bridges.push({
        fromClipId: prev.clipId,
        toClipId: cur.clipId,
        cutMs: cur.startMs,
        kind: i % 2 === 1 ? 'j_cut' : 'l_cut',
        overlapMs: 500,
        reason: '相邻环境/现场声切点可试做 0.5s J-Cut 或 L-Cut 平滑空间过渡（视实际听感决定）。',
      });
    }
  }

  // 噪声底提示（依据 shot audioFeatures）
  for (const s of shots) {
    const rms = s.audioFeatures?.rmsDb;
    if (typeof rms === 'number' && rms > -12 && s.audioRole !== 'dialogue') {
      issues.push({
        code: 'noise_floor_high',
        severity: 'warning',
        startMs: s.startMs,
        endMs: s.endMs,
        clipIds: [s.shotId],
        message: `片段平均电平偏高（${rms.toFixed(1)} dBFS），可能存在过爆或强风噪。`,
        suggestion: '请实际试听确认；若非情绪高潮，适度压低增益或保留轻微降噪余量。',
      });
    }
  }

  return {
    summary,
    layers,
    duckingPlans,
    bridges: bridges.slice(0, 12),
    loudnessTarget: {
      integratedLufs: opts.targetLufs ?? -14,
      truePeakDbtp: opts.targetTruePeakDbtp ?? -1.0,
      note: '网络发布常见参考值（响度达标不等于听感自然，仍须人工/真实音频试听）。',
    },
    issues: issues.slice(0, 40),
    policyNote: opts.hasAuthorizedMusic
      ? '已授权配乐：仅作自动避让建议，不自动改写时间轴。'
      : '无授权配乐：优先保留真实原声与环境声，严禁合成配乐或将机械 TTS 当作默认交付。',
  };
}
