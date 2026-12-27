import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import {
  aestheticReviewInputSchema,
  analyzeEditorialCraft,
  blindRubricScoresSchema,
  calculateWeightedRubricScore,
  conceptCompareInputSchema,
  evaluateAestheticReview,
  evaluateCreativeConcepts,
  type StyleGateFinding,
} from '@vlogcut/core/director';
import type { ProjectDocument } from '@vlogcut/core';
import { analyzeSoundDesign, id, type ScopedPreferenceRule } from '@vlogcut/core/intelligence';
import { evidenceCapturedRange, listEvidenceLedger } from './evidence.js';
import { loadKnowledgeBase } from './knowledge.js';
import { readGlobalUserPreferences } from './knowledge-packs.js';
import { currentSource, readShots, transcripts } from './library.js';
import { getPlan, project } from './plans.js';
import { checkLiveReviewTarget, detectProjectHasRealAudio, resolveTargetDoc, reviewKey, type ReviewSessionState } from './review.js';
import { getStyleDna, getStyleDnaConfig, setStyleLearningEnabled } from './styles.js';
import { Vault, shortId } from './vault.js';
import { computeWatchContentHash } from './watch.js';

export const conceptCompareOpShape = {
  ...conceptCompareInputSchema.shape,
};

export async function directConcepts(v: Vault, input: z.output<z.ZodObject<typeof conceptCompareOpShape>>) {
  const ledger = new Map(listEvidenceLedger(v).map((e) => [e.evidenceId, e]));
  const shots = new Map(readShots(v).map((s) => [s.shotId, s]));
  const checked = new Set<string>();
  const allEvIds = new Set<string>();
  for (const c of input.concepts) for (const eid of c.evidenceIds) allEvIds.add(eid);

  for (const key of allEvIds) {
    const e = ledger.get(key);
    const s = e?.shotId && shots.get(e.shotId);
    if (
      !s ||
      !e ||
      s.excluded ||
      e.planId ||
      e.previewId ||
      e.renderHash ||
      (e.projectId && e.projectId !== v.id) ||
      (e.assetId && e.assetId !== s.assetId) ||
      e.sourceHash !== s.sourceHash ||
      e.state !== 'CONFIRMED' ||
      !evidenceCapturedRange(e)
    ) {
      throw Error('需要当前未排除镜头的已确认源证据：' + key);
    }
    const ident = JSON.stringify([s.sourcePath, s.sourceHash]);
    if (!checked.has(ident)) {
      await currentSource(v, s);
      checked.add(ident);
    }
  }

  const rejected = new Set<string>(input.rejectedTechniques);
  if (input.styleId) {
    const dna = getStyleDna(v, input.styleId).dna;
    for (const r of Object.keys(dna.rejectedTechniques)) rejected.add(r);
  }
  const prefs = v.get<{ rules?: ScopedPreferenceRule[] }>(PREFS_KEY, { rules: [] });
  const activePrefs = (prefs.rules ?? [])
    .filter((r) => r.active && r.confirmedByHuman)
    .map((r) => `${r.scope}:${r.statement}`);

  return evaluateCreativeConcepts({
    ...input,
    rejectedTechniques: [...rejected],
    activePreferences: [...new Set([...input.activePreferences, ...activePrefs])],
  });
}

export function analyzeProjectCraft(
  v: Vault,
  opts: { shotIds?: string[]; protectedDialogueShotIds?: string[]; protectedActionShotIds?: string[]; allowUniformPacing?: boolean } = {},
) {
  const all = readShots(v).filter((s) => !s.excluded && s.kind !== 'audio');
  const selected = opts.shotIds?.length
    ? opts.shotIds.map((sid) => all.find((s) => s.shotId === sid)).filter((s): s is NonNullable<typeof s> => Boolean(s))
    : all;
  return analyzeEditorialCraft(selected, opts);
}

export function analyzeProjectSoundDesign(
  v: Vault,
  opts: { hasAuthorizedMusic?: boolean; targetLufs?: number; targetTruePeakDbtp?: number } = {},
) {
  const doc = project(v).doc;
  const shots = readShots(v).filter((s) => !s.excluded);
  const segs = [...new Set(shots.map((s) => s.assetId))].flatMap((aid) => transcripts(v, aid));
  return analyzeSoundDesign(doc, shots, segs, opts);
}

function mergeIntervals(intervals: Array<{ startMs: number; endMs: number }>, gapTolMs: number) {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: Array<{ startMs: number; endMs: number }> = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.startMs <= last.endMs + gapTolMs) {
      last.endMs = Math.max(last.endMs, cur.endMs);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function coversTimeRange(
  intervals: Array<{ startMs: number; endMs: number }>,
  startMs: number,
  endMs: number,
  tolMs: number,
): boolean {
  const merged = mergeIntervals(intervals, tolMs);
  return merged.some((iv) => iv.startMs <= startMs + tolMs && iv.endMs >= endMs - tolMs);
}

type EvidenceCoverageClass = 'static_frame' | 'sampled_discrete' | 'continuous_motion' | 'continuous_audio';
type CheckCoverageClass = 'static_composition' | 'sampled_overview' | 'continuous_motion' | 'continuous_audio';

const DIMENSION_CHECK_CLASS: Record<string, CheckCoverageClass> = {
  mobile_readability: 'static_composition',
  template_cliche: 'static_composition',
  visual_repetition: 'sampled_overview',
  intent_alignment: 'sampled_overview',
  rhythm_mechanical: 'continuous_motion',
  motion_info_value: 'continuous_motion',
  meaningless_transition: 'continuous_motion',
  hook_strength: 'continuous_motion',
  sound_naturalness: 'continuous_audio',
};

const MAX_DENSE_SAMPLE_GAP_MS = 500;

function extractSampledPointsMs(e: {
  kind: string;
  timelineTimeMs?: number;
  sourceTimeMs: number;
  meta?: Record<string, unknown>;
}): { cls: Exclude<EvidenceCoverageClass, 'continuous_audio'>; pointsMs: number[]; continuous?: { startMs: number; endMs: number } } {
  const m = e.meta ?? {};
  if (e.kind === 'motion_clip') {
    const startMs = typeof m.sourceStartMs === 'number' && Number.isFinite(m.sourceStartMs) ? m.sourceStartMs : NaN;
    const endMs = typeof m.sourceEndMs === 'number' && Number.isFinite(m.sourceEndMs) ? m.sourceEndMs : NaN;
    return {
      cls: 'continuous_motion',
      pointsMs: [],
      continuous: Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? { startMs, endMs } : undefined,
    };
  }
  if (e.kind === 'contact_sheet') {
    const pts: number[] = [];
    if (Array.isArray(m.timestamps)) {
      for (const item of m.timestamps) {
        const sec = item && typeof item === 'object' ? (item as { timeSec?: unknown }).timeSec : undefined;
        if (typeof sec === 'number' && Number.isFinite(sec)) pts.push(Math.round(sec * 1000));
      }
    } else if (Array.isArray(m.sampledTimesMs)) {
      for (const t of m.sampledTimesMs) {
        if (typeof t === 'number' && Number.isFinite(t)) pts.push(Math.round(t));
      }
    }
    const sorted = [...new Set(pts)].sort((a, b) => a - b);
    return { cls: 'sampled_discrete', pointsMs: sorted };
  }
  if (e.kind === 'frame_sequence') {
    const pts: number[] = [];
    if (Array.isArray(m.sampledTimesMs)) {
      for (const t of m.sampledTimesMs) {
        if (typeof t === 'number' && Number.isFinite(t)) pts.push(Math.round(t));
      }
    }
    const sorted = [...new Set(pts)].sort((a, b) => a - b);
    return { cls: 'sampled_discrete', pointsMs: sorted };
  }
  // Single frame (full_frame / roi_frame / cut): use ONLY the actual captured frame PTS, NEVER a fake +-500ms window.
  const pt =
    e.kind === 'cut'
      ? (Number.isFinite(e.sourceTimeMs) ? e.sourceTimeMs : e.timelineTimeMs)
      : (Number.isFinite(e.timelineTimeMs) ? e.timelineTimeMs : e.sourceTimeMs);
  return {
    cls: 'static_frame',
    pointsMs: typeof pt === 'number' && Number.isFinite(pt) ? [Math.round(pt)] : [],
  };
}

function coversDenseOrContinuous(
  continuousIntervals: Array<{ startMs: number; endMs: number }>,
  discretePointsMs: number[],
  startMs: number,
  endMs: number,
  frameTolMs: number,
): { ok: boolean; reason?: string; mode?: 'continuous' | 'dense_sampled' | 'single_frame_slice' } {
  if (coversTimeRange(continuousIntervals, startMs, endMs, frameTolMs)) {
    return { ok: true, mode: 'continuous' };
  }
  const spanMs = endMs - startMs;
  const pts = [...new Set(discretePointsMs)].sort((a, b) => a - b);
  // Very short single-frame slice (<= 2 * frameTolMs): satisfied if an actual frame PTS hits the slice.
  if (spanMs <= 2 * frameTolMs) {
    const hit = pts.some((p) => p - frameTolMs <= startMs && p + frameTolMs >= endMs);
    return hit
      ? { ok: true, mode: 'single_frame_slice' }
      : { ok: false, reason: `引用帧时间点 [${pts.join(',') || '无'}]ms 未命中声明区间 [${startMs}, ${endMs}]ms（单帧容差 ±${frameTolMs}ms，不再按 ±500ms 估算）。` };
  }
  // Multi-frame continuous-motion/rhythm span: require continuous clip OR dense sampling (max gap <= 500ms) covering boundaries.
  const inWindow = pts.filter((p) => p >= startMs - frameTolMs && p <= endMs + frameTolMs);
  if (inWindow.length < 2) {
    return {
      ok: false,
      reason: `引用证据未覆盖声明区间 [${startMs}, ${endMs}]ms（区间内仅有 ${inWindow.length} 个实际采样点，不允许用单帧或稀疏抽样跨空档证明连续节奏或动作）。`,
    };
  }
  if (inWindow[0] > startMs + MAX_DENSE_SAMPLE_GAP_MS || inWindow[inWindow.length - 1] < endMs - MAX_DENSE_SAMPLE_GAP_MS) {
    return {
      ok: false,
      reason: `引用采样点 [${inWindow[0]}..${inWindow[inWindow.length - 1]}]ms 未充分覆盖声明区间 [${startMs}, ${endMs}]ms 边界（最大允许空档 ${MAX_DENSE_SAMPLE_GAP_MS}ms）。`,
    };
  }
  for (let i = 1; i < inWindow.length; i++) {
    const gap = inWindow[i] - inWindow[i - 1];
    if (gap > MAX_DENSE_SAMPLE_GAP_MS) {
      return {
        ok: false,
        reason: `引用采样点在 ${inWindow[i - 1]}ms → ${inWindow[i]}ms 之间存在 ${gap}ms 盲区（超出连续节奏/动作最大允许间隔 ${MAX_DENSE_SAMPLE_GAP_MS}ms）。`,
      };
    }
  }
  return { ok: true, mode: 'dense_sampled' };
}

function coversSampledOverviewOrStatic(
  continuousIntervals: Array<{ startMs: number; endMs: number }>,
  discretePointsMs: number[],
  startMs: number,
  endMs: number,
  frameTolMs: number,
  allowSparseOverview: boolean,
): { ok: boolean; reason?: string } {
  if (coversTimeRange(continuousIntervals, startMs, endMs, frameTolMs)) return { ok: true };
  const pts = [...new Set(discretePointsMs)].sort((a, b) => a - b);
  const spanMs = endMs - startMs;
  if (spanMs <= 2 * frameTolMs) {
    const hit = pts.some((p) => p - frameTolMs <= startMs && p + frameTolMs >= endMs);
    return hit
      ? { ok: true }
      : { ok: false, reason: `引用帧时间点 [${pts.join(',') || '无'}]ms 未命中声明区间 [${startMs}, ${endMs}]ms（单帧容差 ±${frameTolMs}ms）。` };
  }
  // For overview checks (e.g. visual_repetition / intent_alignment) across a broad range,
  // allow contact_sheet only when actual samples are distributed inside the declared range (never an empty gap).
  if (allowSparseOverview) {
    const inWindow = pts.filter((p) => p >= startMs - frameTolMs && p <= endMs + frameTolMs);
    if (inWindow.length >= 2 && inWindow[inWindow.length - 1] - inWindow[0] >= Math.min(spanMs * 0.5, spanMs)) {
      return { ok: true };
    }
    if (inWindow.length === 0) {
      return { ok: false, reason: `抽样证据在声明区间 [${startMs}, ${endMs}]ms 内没有任何实际采样时间点。` };
    }
    return { ok: false, reason: `抽样证据在 [${startMs}, ${endMs}]ms 内覆盖不足（仅 ${inWindow.length} 个采样点，跨度不足以支撑概览）。` };
  }
  // Static composition check with explicit range: must cover strictly with frame PTS / continuous clip.
  const pointIntervals = pts.map((p) => ({ startMs: p - frameTolMs, endMs: p + frameTolMs }));
  if (coversTimeRange([...continuousIntervals, ...pointIntervals], startMs, endMs, frameTolMs)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `静态构图维度引用证据未覆盖声明区间 [${startMs}, ${endMs}]ms（实际采样点 [${pts.join(',') || '无'}]ms，容差 ±${frameTolMs}ms）。`,
  };
}

function evaluateStyleComplianceGate(v: Vault, doc: ProjectDocument, styleId?: string): StyleGateFinding[] {
  if (!styleId) return [];
  const styleDoc = loadKnowledgeBase().find((d) => d.id === styleId);
  if (!styleDoc) return [];

  const findings: StyleGateFinding[] = [];
  const overlayLevel = styleDoc.overlayLevel;
  const bannedFilters = new Set(styleDoc.bannedFilters);

  for (const track of doc.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.disabled) continue;

      // 1. L0 零文字风格：拦截多余字幕/标题/文字片段
      if (overlayLevel === 'L0' && (clip.type === 'text' || clip.type === 'subtitle')) {
        findings.push({
          ruleId: 'l0_zero_text_violation',
          severity: 'block',
          clipId: clip.id,
          message: `当前主风格 ${styleDoc.id} 为 L0 零文字沉浸风格，但时间轴仍包含启用中的 ${clip.type} 片段（${clip.id}）。`,
          fix: `Fix: 删除或禁用片段 ${clip.id} 以守住 L0 零文字留白；若用户本次对话明确要求加字（L1 覆盖），请改用 L1/L2 风格卡或说明覆盖依据。`,
        });
      }

      // 2. BANNED 滤镜黑名单检查
      if ((clip.type === 'video' || clip.type === 'image') && clip.filter?.presetId && bannedFilters.has(clip.filter.presetId)) {
        findings.push({
          ruleId: 'banned_filter_preset',
          severity: 'warn',
          clipId: clip.id,
          message: `片段 ${clip.id} 使用了风格 ${styleDoc.id} 黑名单中的滤镜预设 ${clip.filter.presetId}。`,
          fix: `Fix: 将片段 ${clip.id} 的滤镜改为 original 或贴近真实光线的克制影调，避免破坏本风格质感。`,
        });
      }

      // 3. OpenFilm 挂载场景反 PPT 彩框 / H.264 深色线性渐变防色带检查
      if (clip.type === 'scene' && clip.src) {
        try {
          const absScene = v.store.resolveSafeProjectFile(v.id, clip.src);
          if (fs.existsSync(absScene) && fs.statSync(absScene).isFile()) {
            const html = fs.readFileSync(absScene, 'utf8');
            if (overlayLevel === 'L0') {
              findings.push({
                ruleId: 'l0_scene_overlay_violation',
                severity: 'block',
                clipId: clip.id,
                scenePath: clip.src,
                message: `当前主风格 ${styleDoc.id} 为 L0 零文字沉浸风格，但时间轴挂载了 OpenFilm 叠层场景 ${clip.src}。`,
                fix: `Fix: 移除场景片段 ${clip.id}（${clip.src}），保持实拍原画面零遮挡。`,
              });
            }
            if (
              (overlayLevel === 'L0' || overlayLevel === 'L1' || overlayLevel === 'L2') &&
              (/border(?:-width)?\s*:\s*(?:[3-9]|\d{2,})px\s+solid/i.test(html) ||
                /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\.[7-9]\d*\s*\)/i.test(html) ||
                /box-shadow\s*:[^;]*(?:#00ff|rgba\(\s*0\s*,\s*255|#a855f7|magenta|cyan)/i.test(html))
            ) {
              findings.push({
                ruleId: 'ppt_colored_box_cliche',
                severity: 'block',
                clipId: clip.id,
                scenePath: clip.src,
                message: `场景 ${clip.src} 命中反 PPT 护栏（检测到粗实线边框、厚重全屏暗纱或霓虹发光阴影），与 ${overlayLevel} 风格冲突。`,
                fix: `Fix: 移除粗边框/厚黑幕/霓虹发光，改用官方零 PPT 纪录片模板（1px 细线 + 无框贴边 + inset:0 柔和径向过渡）并用 scene.preview_frame 复核。`,
              });
            }
            if (
              /linear-gradient\([^)]*rgba\(\s*0\s*,\s*0\s*,\s*0/i.test(html) &&
              !/radial-gradient\(/i.test(html)
            ) {
              findings.push({
                ruleId: 'h264_linear_gradient_banding',
                severity: 'warn',
                clipId: clip.id,
                scenePath: clip.src,
                message: `场景 ${clip.src} 使用了深色线性渐变遮罩，H.264 压缩下容易出现断层色带。`,
                fix: `Fix: 将 ${clip.src} 的深色线性渐变改为全画幅 inset:0 径向柔和渐变（radial-gradient）以消除 H.264 色带。`,
              });
            }
          }
        } catch {
          // 路径越界或文件缺失由审片依赖校验单独拦截
        }
      }
    }
  }

  return findings;
}

export async function runAestheticReview(v: Vault, rawInput: unknown) {
  const parsed = aestheticReviewInputSchema.parse(rawInput);

  // 显式拦截不存在的 planId 与未通过预演的纯源素材替代审片
  if (parsed.planId) {
    const plan = getPlan(v, parsed.planId);
    if (!plan) throw Error(`审片方案不存在：${parsed.planId}`);
  }

  const session = v.get<ReviewSessionState | null>(reviewKey(parsed.planId), null);
  const liveTarget = checkLiveReviewTarget(v, session, parsed.planId);
  const blockedReasons: string[] = [];

  if (!liveTarget.targetValid || !session || !session.renderHash || !session.watchFile) {
    blockedReasons.push(liveTarget.staleReason ?? '尚未执行 review.prepare 生成并绑定当前目标的试看渲染');
  }

  // 解析当前真实目标文档并重算完整依赖指纹（HTML 源码、相对子资源、LUT、素材与时间轴配置）
  const resolved = await resolveTargetDoc(v, parsed.planId);
  const targetDoc = resolved.doc;
  const liveContentHash = await computeWatchContentHash(v.project, targetDoc);
  const liveHasAudio = Boolean(liveTarget.hasAudio || (await detectProjectHasRealAudio(v, targetDoc)));
  const targetDurationMs = Math.max(0, liveTarget.durationMs);
  const targetFps = Math.max(1, session?.targetFps || liveTarget.fps || 15);
  const frameTolMs = Math.min(70, Math.max(20, Math.round(1000 / targetFps)));

  if (session && liveTarget.targetValid) {
    if (!session.targetContentHash) {
      blockedReasons.push('当前审片会话缺少目标依赖指纹（HTML/子资源/LUT/素材），请重新执行 review.prepare。');
    } else if (session.targetContentHash !== liveContentHash) {
      blockedReasons.push(
        `当前目标依赖指纹已变化（HTML 源码/相对子资源/LUT/素材或工程配置已修改），旧审片证据已失效，请重新执行 review.prepare。`,
      );
    }
  }

  // 建立当前活跃时间轴 clipId 索引，供 clipId 存在性与时间范围校验使用
  const activeClips = new Map<string, { startMs: number; endMs: number }>();
  for (const t of targetDoc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) {
      if (c.disabled) continue;
      const startMs = Math.max(0, Math.round(c.at * 1000));
      const endMs = Math.max(startMs, Math.round((c.at + c.duration) * 1000));
      activeClips.set(c.id, { startMs, endMs });
    }
  }

  // 核查当前工程时间轴引用的所有已索引源素材哈希未发生篡改/替换
  const referencedSources = new Map<string, string>();
  const shots = readShots(v);
  for (const t of targetDoc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) {
      if (c.disabled || !c.src) continue;
      const matched = shots.find((s) => s.sourcePath === c.src);
      if (matched) {
        try {
          await currentSource(v, matched);
          referencedSources.set(matched.sourcePath, matched.sourceHash);
        } catch (err) {
          blockedReasons.push(`源素材已变化或失效（${matched.sourcePath}）：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  const ledger = new Map(listEvidenceLedger(v).map((e) => [e.evidenceId, e]));
  const visualKinds = new Set(['full_frame', 'contact_sheet', 'roi_frame', 'motion_clip', 'frame_sequence', 'cut']);
  const audioKinds = new Set(['audio_snippet']);

  let anyBoundVisual = false;
  let soundHasBoundAudioPass = false;
  let continuousVisualVerified = false;
  const allAudioIntervals: Array<{ startMs: number; endMs: number }> = [];
  const classSummary = {
    static_composition: { evidenceClasses: new Set<EvidenceCoverageClass>(), sampledPointsCount: 0 },
    sampled_overview: { evidenceClasses: new Set<EvidenceCoverageClass>(), sampledPointsCount: 0 },
    continuous_motion: { evidenceClasses: new Set<EvidenceCoverageClass>(), sampledPointsCount: 0, isContinuousVerified: false },
    continuous_audio: { evidenceClasses: new Set<EvidenceCoverageClass>(), coveredRanges: [] as Array<{ startMs: number; endMs: number }>, isFullAudioVerified: false },
  };

  for (const c of parsed.checks) {
    const checkClass: CheckCoverageClass = DIMENSION_CHECK_CLASS[c.dimension] ?? 'static_composition';

    // 1. 目标 clipId 与审片时间范围合法性校验（严禁越界）
    const clipBounds = c.clipId ? activeClips.get(c.clipId) : undefined;
    if (c.clipId && !clipBounds) {
      blockedReasons.push(`维度 ${c.dimension} 引用的 clipId 不存在于当前目标时间轴：${c.clipId}`);
    }
    if (c.startMs !== undefined && (c.startMs < 0 || c.startMs >= targetDurationMs)) {
      blockedReasons.push(`维度 ${c.dimension} 声明的 startMs=${c.startMs} 超出当前视频时长 [0, ${targetDurationMs}]ms。`);
    }
    if (c.endMs !== undefined && c.endMs > targetDurationMs) {
      blockedReasons.push(`维度 ${c.dimension} 声明的 endMs=${c.endMs} 超出当前视频时长 [0, ${targetDurationMs}]ms。`);
    }
    if (clipBounds && (c.startMs !== undefined || c.endMs !== undefined)) {
      const s = c.startMs ?? 0;
      const e = c.endMs ?? targetDurationMs;
      if (e <= clipBounds.startMs || s >= clipBounds.endMs) {
        blockedReasons.push(`维度 ${c.dimension} 声明区间 [${s}, ${e}]ms 与目标片段 ${c.clipId} [${clipBounds.startMs}, ${clipBounds.endMs}]ms 无重叠。`);
      }
    }

    // 2. 音频适用性门禁：存在有效音轨时，禁止通过 not_applicable 绕过音频审片
    if (c.dimension === 'sound_naturalness' && c.verdict === 'not_applicable' && liveHasAudio) {
      blockedReasons.push('当前目标存在有效音轨，禁止将 sound_naturalness 标记为 not_applicable 绕过音频审片。');
    }

    // 3. 逐条核验证据绑定、模态与实际 PTS/连续覆盖范围
    const visualContinuousIntervals: Array<{ startMs: number; endMs: number }> = [];
    const visualSampledPointsMs: number[] = [];
    const audioIntervals: Array<{ startMs: number; endMs: number }> = [];
    const checkEvidenceClasses = new Set<EvidenceCoverageClass>();
    let hasBoundVisual = false;
    let hasBoundAudio = false;

    for (const eid of c.evidenceIds) {
      const e = ledger.get(eid);
      if (!e || e.state !== 'CONFIRMED' || (e.projectId && e.projectId !== v.id)) {
        throw Error(`审美审片引用的证据未确认、不属于当前工程或不存在：${eid}`);
      }
      if (liveTarget.targetValid && session?.renderHash) {
        if (!e.renderHash) {
          blockedReasons.push(`证据 ${eid} 是普通源素材证据，未绑定当前试看渲染哈希（renderHash），不能替代成片审片证据。`);
          continue;
        }
        if (e.renderHash !== session.renderHash) {
          blockedReasons.push(`证据 ${eid} 的 renderHash 与当前试看渲染不一致（已过期）。`);
          continue;
        }
        if (parsed.planId ? e.planId !== parsed.planId : Boolean(e.planId)) {
          blockedReasons.push(`证据 ${eid} 绑定的方案（${e.planId ?? 'timeline'}）与当前审片目标（${parsed.planId ?? 'timeline'}）不匹配。`);
          continue;
        }
        if (session.previewId && e.previewId && e.previewId !== session.previewId) {
          blockedReasons.push(`证据 ${eid} 绑定的 previewId 与当前预演不一致。`);
          continue;
        }
      }

      if (e.modality === 'visual' && visualKinds.has(e.kind)) {
        hasBoundVisual = true;
        anyBoundVisual = true;
        const info = extractSampledPointsMs(e);
        checkEvidenceClasses.add(info.cls);
        if (info.cls === 'continuous_motion') {
          if (info.continuous) {
            visualContinuousIntervals.push(info.continuous);
          } else if (Number.isFinite(e.timelineStartMs) && Number.isFinite(e.timelineEndMs) && e.timelineEndMs! > e.timelineStartMs!) {
            visualContinuousIntervals.push({ startMs: e.timelineStartMs!, endMs: e.timelineEndMs! });
          }
        } else {
          visualSampledPointsMs.push(...info.pointsMs);
        }
      }
      if (e.modality === 'audio' && audioKinds.has(e.kind)) {
        if (e.path) {
          try {
            const absAudio = v.store.resolveSafeProjectFile(v.id, e.path);
            if (fs.existsSync(absAudio) && fs.statSync(absAudio).size > 0) {
              hasBoundAudio = true;
              checkEvidenceClasses.add('continuous_audio');
              if (Number.isFinite(e.timelineStartMs) && Number.isFinite(e.timelineEndMs) && e.timelineEndMs! > e.timelineStartMs!) {
                const iv = { startMs: e.timelineStartMs!, endMs: e.timelineEndMs! };
                audioIntervals.push(iv);
                allAudioIntervals.push(iv);
              }
            }
          } catch {
            // reject unsafe or missing audio evidence path
          }
        }
      }
    }

    if (checkClass === 'continuous_audio') {
      for (const ec of checkEvidenceClasses) classSummary.continuous_audio.evidenceClasses.add(ec);
    } else {
      for (const ec of checkEvidenceClasses) classSummary[checkClass].evidenceClasses.add(ec);
      classSummary[checkClass].sampledPointsCount += new Set(visualSampledPointsMs).size;
    }

    if (c.verdict === 'pass') {
      const claimStart = c.startMs !== undefined || c.endMs !== undefined ? (c.startMs ?? 0) : clipBounds?.startMs;
      const claimEnd = c.startMs !== undefined || c.endMs !== undefined ? (c.endMs ?? targetDurationMs) : clipBounds?.endMs;
      const hasClaimRange = claimStart !== undefined && claimEnd !== undefined && claimEnd > claimStart;

      if (c.dimension === 'sound_naturalness') {
        if (!liveHasAudio) {
          blockedReasons.push('当前工程/试看渲染无真实音轨，禁止将 sound_naturalness 标记为 pass。');
        } else if (!hasBoundAudio) {
          blockedReasons.push('sound_naturalness 标记为 pass 时必须引用当前渲染版本的有效音频证据（禁止用视觉证据替代听觉审片）。');
        } else if (hasClaimRange && !coversTimeRange(audioIntervals, claimStart!, claimEnd!, frameTolMs)) {
          blockedReasons.push(`sound_naturalness 引用音频证据未覆盖声明区间 [${claimStart}, ${claimEnd}]ms。`);
        } else {
          soundHasBoundAudioPass = true;
        }
      } else if (!hasBoundVisual && liveTarget.targetValid) {
        blockedReasons.push(`视觉维度 ${c.dimension} 标记为 pass 时必须引用当前渲染版本的有效视觉证据。`);
      } else if (hasClaimRange) {
        if (checkClass === 'continuous_motion') {
          const res = coversDenseOrContinuous(visualContinuousIntervals, visualSampledPointsMs, claimStart!, claimEnd!, frameTolMs);
          if (!res.ok) {
            blockedReasons.push(`视觉维度 ${c.dimension} 证据覆盖不足：${res.reason}`);
          } else if (res.mode === 'continuous' || res.mode === 'dense_sampled') {
            continuousVisualVerified = true;
            classSummary.continuous_motion.isContinuousVerified = true;
          }
        } else {
          const res = coversSampledOverviewOrStatic(
            visualContinuousIntervals,
            visualSampledPointsMs,
            claimStart!,
            claimEnd!,
            frameTolMs,
            checkClass === 'sampled_overview',
          );
          if (!res.ok) {
            blockedReasons.push(`视觉维度 ${c.dimension} 证据覆盖不足：${res.reason}`);
          } else if (coversTimeRange(visualContinuousIntervals, claimStart!, claimEnd!, frameTolMs)) {
            continuousVisualVerified = true;
          }
        }
      } else if (visualContinuousIntervals.length > 0) {
        continuousVisualVerified = true;
        if (checkClass === 'continuous_motion') classSummary.continuous_motion.isContinuousVerified = true;
      }
    }
  }

  const mergedAudio = mergeIntervals(allAudioIntervals, frameTolMs);
  classSummary.continuous_audio.coveredRanges = mergedAudio;
  classSummary.continuous_audio.isFullAudioVerified =
    liveHasAudio && targetDurationMs > 0 && coversTimeRange(mergedAudio, 0, targetDurationMs, frameTolMs);

  // 若调用方声称已完成听觉审片，但存在有效音轨且缺少有效音频 pass 证据，必须拦截
  if (parsed.audioEvidenceInspected && liveHasAudio && !soundHasBoundAudioPass) {
    blockedReasons.push('声明 audioEvidenceInspected=true，但未提供覆盖当前渲染版本的有效听觉 pass 证据。');
  }

  const styleGateFindings = evaluateStyleComplianceGate(v, targetDoc, parsed.styleId);
  const styleBlockingReasons = styleGateFindings
    .filter((f) => f.severity === 'block')
    .map((f) => `${f.message} ${f.fix}`);
  const styleReworkIssues = styleGateFindings
    .filter((f) => f.severity === 'block')
    .map((f) => ({
      dimension: 'template_cliche' as const,
      clipId: f.clipId,
      observation: f.message,
      suggestion: f.fix,
    }));

  const base = evaluateAestheticReview(parsed);
  const allBlocked = [...new Set([...base.blockedReasons, ...blockedReasons, ...styleBlockingReasons])];
  const allIssuesToRework = [...base.issuesToRework, ...styleReworkIssues];
  const passed = allBlocked.length === 0 && allIssuesToRework.length === 0 && base.missingDimensions.length === 0;
  const honestyLabel =
    blockedReasons.length > 0 || parsed.technicalDecodeOnly || !parsed.visualEvidenceInspected || !anyBoundVisual
      ? 'unverified_blocked'
      : parsed.audioEvidenceInspected && soundHasBoundAudioPass
        ? 'actual_multimodal_checked'
        : 'visual_only_audio_unverified';

  const result = {
    ...base,
    passed,
    requiresRework: allIssuesToRework.length > 0,
    blockedReasons: allBlocked,
    issuesToRework: allIssuesToRework,
    styleGateFindings,
    honestyLabel,
    coverageSummary: {
      frameTolMs,
      maxDenseSampleGapMs: MAX_DENSE_SAMPLE_GAP_MS,
      isContinuousVisualVerified: continuousVisualVerified,
      isFullAudioVerified: classSummary.continuous_audio.isFullAudioVerified,
      byClass: {
        static_composition: {
          evidenceClasses: [...classSummary.static_composition.evidenceClasses],
          sampledPointsCount: classSummary.static_composition.sampledPointsCount,
        },
        sampled_overview: {
          evidenceClasses: [...classSummary.sampled_overview.evidenceClasses],
          sampledPointsCount: classSummary.sampled_overview.sampledPointsCount,
        },
        continuous_motion: {
          evidenceClasses: [...classSummary.continuous_motion.evidenceClasses],
          sampledPointsCount: classSummary.continuous_motion.sampledPointsCount,
          isContinuousVerified: classSummary.continuous_motion.isContinuousVerified,
        },
        continuous_audio: {
          evidenceClasses: [...classSummary.continuous_audio.evidenceClasses],
          coveredRanges: classSummary.continuous_audio.coveredRanges,
          isFullAudioVerified: classSummary.continuous_audio.isFullAudioVerified,
        },
      },
    },
    binding: {
      projectId: v.id,
      planId: parsed.planId ?? null,
      previewId: session?.previewId ?? null,
      projectRevision: liveTarget.liveRevision,
      renderHash: liveTarget.targetValid ? (session?.renderHash ?? null) : null,
      targetContentHash: liveContentHash,
      sessionContentHash: session?.targetContentHash ?? null,
      targetDurationMs,
      watchFile: liveTarget.targetValid ? (session?.watchFile ?? null) : null,
      targetValid: liveTarget.targetValid && session?.targetContentHash === liveContentHash,
      targetHasAudio: liveHasAudio,
      sourceHashes: Object.fromEntries(referencedSources),
    },
    note: passed
      ? continuousVisualVerified
        ? '审美审片 9 维已绑定当前渲染版本自查通过（仍不可替代独立真人盲评）。'
        : '审美审片 9 维已绑定当前渲染版本自查通过；注：视觉部分基于单帧/离散抽样而非连续逐帧观看，仍不可替代独立真人盲评。'
      : '审美审片未通过、证据失效或缺少当前渲染/真实采样覆盖/模态绑定，请重新 review.prepare / 补齐对应密度与模态证据或局部返工。',
  };
  v.put('beta2/last-aesthetic-review', { ...result, updatedAt: Date.now() });
  return result;
}

export function scoreBlindRubric(v: Vault, rawInput: unknown) {
  const parsed = blindRubricScoresSchema.parse(rawInput);
  let hasVerifiedIndependentRecord = false;
  if (parsed.evaluatorType === 'human_blind_review' && parsed.blindReviewRecordId) {
    const rec = v.get<{
      verifiedByStudio?: boolean;
      reviewerId?: string;
      blindGroupId?: string;
      renderHash?: string;
      recordedAt?: number;
    } | null>('beta2/blind-reviews/' + parsed.blindReviewRecordId, null);
    if (rec?.verifiedByStudio && rec.reviewerId && rec.blindGroupId && rec.renderHash) {
      const watchPath = v.get<ReviewSessionState | null>(reviewKey(undefined), null)?.watchFile;
      if (watchPath && fs.existsSync(v.source(watchPath))) {
        const curHash = crypto.createHash('sha256').update(fs.readFileSync(v.source(watchPath))).digest('hex');
        if (curHash === rec.renderHash) hasVerifiedIndependentRecord = true;
      }
    }
  }
  return calculateWeightedRubricScore(parsed, { hasVerifiedIndependentRecord });
}

const PREFS_KEY = 'preferences/v31b';
interface StoredPrefs {
  version: string;
  revision: string;
  rules: ScopedPreferenceRule[];
  corrections: unknown[];
  updatedAt: number;
}

export function managePreferences(
  v: Vault,
  input: {
    action: 'list' | 'delete_suggestion' | 'set_learning';
    preferenceId?: string;
    enabled?: boolean;
    authorizedProjects?: string[];
  },
) {
  if (input.action === 'set_learning') {
    if (typeof input.enabled !== 'boolean') throw Error('set_learning 需要传入 enabled 布尔值');
    return setStyleLearningEnabled(v, input.enabled, input.authorizedProjects);
  }
  const prefs = v.get<StoredPrefs>(PREFS_KEY, { version: '1', revision: 'init', rules: [], corrections: [], updatedAt: Date.now() });
  if (input.action === 'list') {
    const globalConfirmedPreferences = readGlobalUserPreferences();
    return {
      learningConfig: getStyleDnaConfig(v),
      tiers: {
        explicit_human: prefs.rules.filter((r) => r.confirmedByHuman && r.scope !== 'item'),
        inferred_history: prefs.rules.filter((r) => !r.confirmedByHuman && r.scope !== 'item'),
        single_task: prefs.rules.filter((r) => r.scope === 'item'),
      },
      globalConfirmedPreferences,
      policyNote: '区分用户明确偏好、历史推断与单次任务要求；禁止跨项目擅自读取未授权素材。全局本地偏好仅读取经用户明确确认的条目。',
    };
  }
  if (!input.preferenceId) throw Error('delete_suggestion 需要传入 preferenceId');
  const idx = prefs.rules.findIndex((r) => r.preferenceId === input.preferenceId);
  if (idx < 0) throw Error(`未找到偏好项：${input.preferenceId}`);
  if (prefs.rules[idx].confirmedByHuman) {
    throw Error('该偏好已被人工确认，MCP 不得直接删除人工确认规则，请在 Studio 中修改或删除');
  }
  const nextRules = prefs.rules.filter((r) => r.preferenceId !== input.preferenceId);
  const nextRev = shortId('prefrev', prefs.revision, nextRules);
  v.put(PREFS_KEY, { ...prefs, revision: nextRev, rules: nextRules, updatedAt: Date.now() });
  return { deleted: true, preferenceId: input.preferenceId, preferenceRevision: nextRev };
}

export const beta2Schemas = {
  conceptCompareOpShape,
  aestheticReviewShape: aestheticReviewInputSchema.shape,
  blindRubricShape: blindRubricScoresSchema.shape,
  craftAnalyzeShape: {
    shotIds: z.array(id).optional(),
    protectedDialogueShotIds: z.array(id).optional(),
    protectedActionShotIds: z.array(id).optional(),
    allowUniformPacing: z.boolean().optional(),
  },
  audioDesignShape: {
    hasAuthorizedMusic: z.boolean().optional(),
    targetLufs: z.number().min(-30).max(-6).optional(),
    targetTruePeakDbtp: z.number().min(-6).max(0).optional(),
  },
  preferencesManageShape: {
    action: z.enum(['list', 'delete_suggestion', 'set_learning']),
    preferenceId: id.optional(),
    enabled: z.boolean().optional(),
    authorizedProjects: z.array(id).optional(),
  },
};
