import type { ShotRecord } from '../intelligence/contracts.js';

export interface CraftIssue {
  code:
    | 'scale_monotony'
    | 'direction_conflict'
    | 'sightline_risk'
    | 'repeated_info'
    | 'action_cut_risk'
    | 'dialogue_cut_risk'
    | 'broll_imbalance'
    | 'no_breathing_room'
    | 'callback_opportunity'
    | 'jl_cut_opportunity';
  severity: 'info' | 'warning';
  index: number;
  shotIds: string[];
  message: string;
  suggestion: string;
}

export interface CraftAnalysisResult {
  shotCount: number;
  totalDurationMs: number;
  scaleSequence: string[];
  durationStats: { minMs: number; maxMs: number; medianMs: number; meanMs: number; varianceMs2: number };
  mechanicalPacingRisk: boolean;
  issues: CraftIssue[];
  summary: string;
}

const OPPOSITE_DIRS = new Map<string, string>([
  ['left_to_right', 'right_to_left'],
  ['right_to_left', 'left_to_right'],
  ['left', 'right'],
  ['right', 'left'],
  ['up', 'down'],
  ['down', 'up'],
  ['push', 'pull'],
  ['pull', 'push'],
  ['in', 'out'],
  ['out', 'in'],
]);

/**
 * 专业镜头语言与节奏分析（只读启发式提示，不强行卡点、不快剪、不伪造故事）。
 * 复用现有 ShotRecord（来自 shot-graph / continuity / selects）。
 */
export function analyzeEditorialCraft(
  shots: ShotRecord[],
  opts: { protectedDialogueShotIds?: string[]; protectedActionShotIds?: string[]; allowUniformPacing?: boolean } = {},
): CraftAnalysisResult {
  if (!shots.length) {
    return {
      shotCount: 0,
      totalDurationMs: 0,
      scaleSequence: [],
      durationStats: { minMs: 0, maxMs: 0, medianMs: 0, meanMs: 0, varianceMs2: 0 },
      mechanicalPacingRisk: false,
      issues: [],
      summary: '无镜头可分析',
    };
  }

  const protectedDialogue = new Set(opts.protectedDialogueShotIds ?? []);
  const protectedAction = new Set(opts.protectedActionShotIds ?? []);
  const issues: CraftIssue[] = [];
  const scaleSequence = shots.map((s) => s.shotScale ?? 'unknown');
  const durs = shots.map((s) => (Number.isFinite(s.durationMs) && s.durationMs > 0 ? s.durationMs : 0));
  const totalDurationMs = durs.reduce((a, b) => a + b, 0);
  const sorted = [...durs].sort((a, b) => a - b);
  const meanMs = totalDurationMs / durs.length;
  const medianMs = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const varianceMs2 = durs.reduce((acc, d) => acc + (d - meanMs) ** 2, 0) / durs.length;
  const stdMs = Math.sqrt(varianceMs2);
  const cv = meanMs > 0 ? stdMs / meanMs : 0;
  const mechanicalPacingRisk = !opts.allowUniformPacing && shots.length >= 5 && meanMs > 0 && cv < 0.14;

  if (mechanicalPacingRisk) {
    issues.push({
      code: 'no_breathing_room',
      severity: 'info',
      index: 0,
      shotIds: shots.map((s) => s.shotId).slice(0, 6),
      message: `镜头时长分布过于均匀（变异系数 ${cv.toFixed(2)}），可能呈现机械等长剪辑感。`,
      suggestion: '可按信息密度与动作落点适当长短交替，关键情绪或环境画面保留自然停留。',
    });
  }

  const seenAssetSpans = new Map<string, Array<{ idx: number; startMs: number; endMs: number; shotId: string }>>();
  let sameScaleStreak = 1;
  let brollCount = 0;
  let arollCount = 0;

  for (let i = 0; i < shots.length; i++) {
    const cur = shots[i];
    const isVoicePrimary = cur.audioRole === 'dialogue' || cur.audioRole === 'voiceover';
    const isBroll =
      !isVoicePrimary &&
      (cur.recommendedUsage?.some((u) => /b-?roll|cutaway|insert|空镜|细节|补充/i.test(u)) ||
        cur.narrativeRole?.some((r) => /^(b-?roll|detail|atmosphere|transition|cutaway)$/i.test(r)));
    if (isBroll) brollCount++;
    else arollCount++;

    // 重复信息 / 重叠源区间检测
    const list = seenAssetSpans.get(cur.assetId) ?? [];
    for (const prev of list) {
      const ov = Math.min(prev.endMs, cur.endMs) - Math.max(prev.startMs, cur.startMs);
      if (ov > 400) {
        issues.push({
          code: 'repeated_info',
          severity: 'warning',
          index: i,
          shotIds: [prev.shotId, cur.shotId],
          message: `与前面镜头共享同一素材重叠区间（${ov}ms），可能存在重复信息。`,
          suggestion: '如非刻意回放或首尾呼应，建议删除冗余重复区间或改用备选角度。',
        });
      }
    }
    list.push({ idx: i, startMs: cur.startMs, endMs: cur.endMs, shotId: cur.shotId });
    seenAssetSpans.set(cur.assetId, list);

    // 动作 / 对白完整性保护提示
    if ((protectedAction.has(cur.shotId) || (cur.actionTriplets?.length ?? 0) > 0) && durs[i] < 900) {
      issues.push({
        code: 'action_cut_risk',
        severity: 'warning',
        index: i,
        shotIds: [cur.shotId],
        message: '受保护动作镜头时长偏短（<900ms），需核查起势/接触/落点是否完整。',
        suggestion: '优先保留完整动作落点，不要为凑时长截断关键动作。',
      });
    }
    if ((protectedDialogue.has(cur.shotId) || cur.audioRole === 'dialogue') && durs[i] < 700) {
      issues.push({
        code: 'dialogue_cut_risk',
        severity: 'warning',
        index: i,
        shotIds: [cur.shotId],
        message: '对白镜头时长极短（<700ms），需核查是否截断句尾或否定词。',
        suggestion: '补听前后余量，必要时使用 L-Cut 延留对白声音。',
      });
    }

    if (i > 0) {
      const prev = shots[i - 1];
      // 景别单调检查
      if (cur.shotScale && cur.shotScale !== 'unknown' && cur.shotScale === prev.shotScale) {
        sameScaleStreak++;
        if (sameScaleStreak >= 3) {
          issues.push({
            code: 'scale_monotony',
            severity: 'info',
            index: i,
            shotIds: [prev.shotId, cur.shotId],
            message: `连续 ${sameScaleStreak} 个镜头均为 ${cur.shotScale} 景别。`,
            suggestion: '如非刻意固定机位记录，可穿插特写/全景形成景别呼吸变化。',
          });
        }
      } else {
        sameScaleStreak = 1;
      }

      // 运动方向冲突（轴线/动作连续性）
      const pRawDir = prev.motionDirection ?? prev.cameraMotion;
      const cRawDir = cur.motionDirection ?? cur.cameraMotion;
      const pDir = (pRawDir ?? '').toLowerCase();
      const cDir = (cRawDir ?? '').toLowerCase();
      const opp = OPPOSITE_DIRS.get(pDir);
      if (opp && cDir === opp) {
        issues.push({
          code: 'direction_conflict',
          severity: 'warning',
          index: i,
          shotIds: [prev.shotId, cur.shotId],
          message: `相邻镜头运动方向可能反转（${pRawDir} → ${cRawDir}）。`,
          suggestion: '核查切点原帧；若非刻意对比或转场，建议插入过渡中性镜头或换用方向一致 Take。',
        });
      }

      // J-Cut / L-Cut 声音桥机会
      if (
        prev.assetId !== cur.assetId &&
        prev.audioFeatures.state !== 'none' &&
        cur.audioFeatures.state !== 'none' &&
        Boolean(prev.scene && cur.scene && prev.scene !== cur.scene)
      ) {
        issues.push({
          code: 'jl_cut_opportunity',
          severity: 'info',
          index: i,
          shotIds: [prev.shotId, cur.shotId],
          message: '跨场景切换且两镜均有真实原声，适合尝试 J-Cut（下镜声音提前 0.3–1.2s）或 L-Cut。',
          suggestion: '仅在现场声过渡自然时使用，不强制每一刀都错开音画。',
        });
      }
    }
  }

  // 主镜头 / B-roll 比例提示
  if (shots.length >= 6 && brollCount === 0 && arollCount >= 6) {
    issues.push({
      code: 'broll_imbalance',
      severity: 'info',
      index: 0,
      shotIds: [],
      message: '当前序列全部为主镜头，未标记 B-roll 补充。',
      suggestion: '如为纯长镜头/自然记录无需强加；若为讲解/软件介绍，可按信息需要补充对应细节镜头。',
    });
  }

  // 首尾呼应机会提示
  if (shots.length >= 4) {
    const first = shots[0];
    const last = shots[shots.length - 1];
    if (first.scene && last.scene && first.scene !== last.scene && first.shotScale === last.shotScale) {
      issues.push({
        code: 'callback_opportunity',
        severity: 'info',
        index: shots.length - 1,
        shotIds: [first.shotId, last.shotId],
        message: '首尾景别相近但场景不同，可检查是否能做空间/动作首尾呼应或留白收尾。',
        suggestion: '保持自然收束即可，不必强行制造象征意义。',
      });
    }
  }

  const cappedIssues = issues.slice(0, 40);

  return {
    shotCount: shots.length,
    totalDurationMs,
    scaleSequence,
    durationStats: {
      minMs: Math.min(...durs),
      maxMs: Math.max(...durs),
      medianMs: Math.round(medianMs),
      meanMs: Math.round(meanMs),
      varianceMs2: Math.round(varianceMs2),
    },
    mechanicalPacingRisk,
    issues: cappedIssues,
    summary:
      issues.length > cappedIssues.length
        ? `共 ${shots.length} 镜（${(totalDurationMs / 1000).toFixed(1)}s），发现 ${issues.length} 条镜头语言提示（已展示前 ${cappedIssues.length} 条，仅作创作建议，不强制快剪或卡点）。`
        : `共 ${shots.length} 镜（${(totalDurationMs / 1000).toFixed(1)}s），发现 ${issues.length} 条镜头语言提示（仅作创作建议，不强制快剪或卡点）。`,
  };
}
