import type { ShotIntentPlan, ShotRecord } from '../intelligence/contracts.js';
import { relateTwoShots, scaleRank } from './shot-graph.js';

export interface ContinuityFinding {
  fromShotId: string;
  toShotId: string;
  severity: 'WARNING' | 'SUGGESTION' | 'INTENTIONAL';
  code:
    | 'JUMP_CUT_RISK'
    | 'DIRECTION_REVERSAL'
    | 'BRIGHTNESS_JUMP'
    | 'AUDIO_MISMATCH'
    | 'DUPLICATE_ADJACENT'
    | 'ACTION_TRUNCATED'
    | 'GOOD_SCALE_PROGRESSION';
  message: string;
}

export function evaluateTransitionContinuity(
  fromShot: ShotRecord,
  toShot: ShotRecord,
  options: {
    fromStyle?: ShotIntentPlan;
    toStyle?: ShotIntentPlan;
    fromRange?: { startMs: number; endMs: number };
    toRange?: { startMs: number; endMs: number };
  } = {},
): ContinuityFinding[] {
  const findings: ContinuityFinding[] = [];
  const intentional = Boolean(options.fromStyle?.allowContinuityBreak || options.toStyle?.allowContinuityBreak);
  const edges = relateTwoShots(fromShot, toShot);

  for (const [shot, rng] of [
    [fromShot, options.fromRange],
    [toShot, options.toRange],
  ] as const) {
    if (!rng) continue;
    const actionRange = shot.bestActionRange;
    if (actionRange && (rng.startMs > actionRange.startMs || rng.endMs < actionRange.endMs)) {
      findings.push({
        fromShotId: fromShot.shotId,
        toShotId: toShot.shotId,
        severity: intentional ? 'INTENTIONAL' : 'WARNING',
        code: 'ACTION_TRUNCATED',
        message: intentional
          ? `保留有意截断动作（${options.toStyle?.continuityBreakReason ?? '创作意图'}）`
          : `区间 [${rng.startMs}-${rng.endMs}ms] 可能截断关键动作区间 [${actionRange.startMs}-${actionRange.endMs}ms]`,
      });
    }
  }

  if (edges.some((e) => e.relation === 'DUPLICATE')) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: intentional ? 'INTENTIONAL' : 'WARNING',
      code: 'DUPLICATE_ADJACENT',
      message: intentional
        ? `保留重复对比切点（${options.toStyle?.continuityBreakReason ?? '创作意图'}）`
        : '相邻镜头属于同一重复分组，可能造成重复观感',
    });
  }

  const rA = scaleRank(fromShot.shotScale);
  const rB = scaleRank(toShot.shotScale);
  if (rA !== undefined && rB !== undefined && rB - rA >= 2) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: 'SUGGESTION',
      code: 'GOOD_SCALE_PROGRESSION',
      message: `良好景别递进 (${fromShot.shotScale} → ${toShot.shotScale})`,
    });
  } else if (fromShot.assetId === toShot.assetId && (rA === undefined || rB === undefined || Math.abs(rA - rB) < 2)) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: intentional ? 'INTENTIONAL' : 'SUGGESTION',
      code: 'JUMP_CUT_RISK',
      message: intentional
        ? `保留有意跳切（${options.toStyle?.continuityBreakReason ?? '节奏跳切'}）`
        : '同素材相近景别接剪，注意跳切或 30 度规则；如是有意跳切可标 allowContinuityBreak',
    });
  }

  const dirA = fromShot.motionDirection ?? fromShot.quality?.motionDirection;
  const dirB = toShot.motionDirection ?? toShot.quality?.motionDirection;
  if ((dirA === 'left' && dirB === 'right') || (dirA === 'right' && dirB === 'left')) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: intentional ? 'INTENTIONAL' : 'SUGGESTION',
      code: 'DIRECTION_REVERSAL',
      message: intentional
        ? `保留方向反打（${options.toStyle?.continuityBreakReason ?? '对称对比'}）`
        : `运动方向反转 (${dirA} → ${dirB})，确认是否影响空间轴线`,
    });
  }

  const brightDiff = Math.abs((fromShot.quality?.brightness ?? 128) - (toShot.quality?.brightness ?? 128));
  if (brightDiff > 55) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: intentional ? 'INTENTIONAL' : 'WARNING',
      code: 'BRIGHTNESS_JUMP',
      message: `亮度落差 ${Math.round(brightDiff)}，建议确认反差意图或统一调色`,
    });
  }

  if (
    fromShot.audioFeatures.state !== 'none' &&
    toShot.audioFeatures.state !== 'none' &&
    Math.abs((fromShot.audioFeatures.rmsDb ?? -28) - (toShot.audioFeatures.rmsDb ?? -28)) > 14
  ) {
    findings.push({
      fromShotId: fromShot.shotId,
      toShotId: toShot.shotId,
      severity: 'SUGGESTION',
      code: 'AUDIO_MISMATCH',
      message: '前后镜环境声电平差 > 14dB，建议使用短交叉淡化或 J/L Cut 声桥',
    });
  }

  return findings;
}
