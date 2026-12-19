import { defaultClipForDoc, getProjectDuration } from '../timeline-ops.js';
import type { Clip, ClipProvenance, ClipProvenanceAlternative, ProjectDocument, Track } from '../types.js';
import type { EditPlan, RoughCutEntry, ShotRecord } from './contracts.js';
import type { DecisionsManifest, NarrativeEvent, StructuredShotDecision, TakeComparisonGroup } from './decisions.js';
import type { SelectItem } from './selects.js';
import { normalizeDirective } from './contracts.js';

export interface SelectsCompilerAsset {
  assetId: string;
  kind: 'video' | 'image' | 'audio';
  sourcePath: string;
  sourceHash: string;
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface SelectsCompileContext {
  assets: SelectsCompilerAsset[];
  shots?: ShotRecord[];
  selects: SelectItem[];
  decisionsManifest?: DecisionsManifest | null;
  selection?: string[];
  allowReframe?: boolean;
  allowUnverified?: boolean;
  partialPreview?: boolean;
}

export interface CompiledSelectDecision {
  chapterId: string;
  shotId: string;
  selectId?: string;
  audioSelectId?: string;
  assetId?: string;
  decisionId?: string;
  eventId?: string;
  comparisonGroupId?: string;
  clipId: string;
  trackId: string;
  role: string;
  kind: 'added' | 'overlay' | 'audio';
  atMs: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  objectFit?: string;
  volume?: number;
  reason: string;
}

export interface UnusedSelectInfo {
  selectId: string;
  assetId: string;
  shotId?: string;
  eventGroup: string;
  startMs: number;
  endMs: number;
  humanDecision: SelectItem['humanDecision'];
  status: 'excluded' | 'stale' | 'alternative_not_chosen' | 'kept_reserve_not_included' | 'mandatory_missing';
  reason: string;
}

export interface CompileSelectsResult {
  doc: ProjectDocument;
  decisions: CompiledSelectDecision[];
  warnings: string[];
  durationMs: number;
  offsetMs: number;
  trackCount: number;
  added: number;
  unused: string[];
  unusedDetails: UnusedSelectInfo[];
}

function stableShortTag(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 6);
}

function makeTrack(id: string, name: string, kind: Track['kind'], role?: Track['role']): Track {
  return role ? { id, name, kind, role, clips: [] } : { id, name, kind, clips: [] };
}

function buildAlternatives(
  sel: SelectItem,
  dec: StructuredShotDecision | undefined,
  group: TakeComparisonGroup | undefined,
  selMap: Map<string, SelectItem>,
  assetMap: Map<string, SelectsCompilerAsset>,
  decBySelect: Map<string, StructuredShotDecision>,
  shotMap: Map<string, ShotRecord>,
): ClipProvenanceAlternative[] {
  const seen = new Set<string>([sel.selectId]);
  const out: ClipProvenanceAlternative[] = [];
  const pushCandidate = (candidateId: string, reason?: string, tradeoff?: string, role?: string) => {
    if (!candidateId || seen.has(candidateId)) return;
    const cand = selMap.get(candidateId);
    if (!cand || cand.stale || cand.validity === 'invalidated_source_changed') return;
    if (cand.humanDecision === 'exclude') return;
    const cDec = decBySelect.get(candidateId);
    const eff = cDec?.humanOverride?.decision ?? cDec?.decisionType;
    if (eff === 'excluded') return;
    if (!assetMap.has(cand.assetId) || cDec?.validity?.startsWith('invalidated_') || cDec?.validity === 'stale_selects') return;
    seen.add(candidateId);
    out.push({
      selectId: cand.selectId,
      shotId: cand.shotId,
      decisionId: cDec?.decisionId,
      decisionType: eff,
      verificationState: cand.verificationState,
      protectedRanges: collectProtectedSpans(cand, cand.shotId ? shotMap.get(cand.shotId) : undefined),
      assetId: cand.assetId,
      sourcePath: cand.sourcePath,
      sourceHash: cand.sourceHash,
      startMs: cand.startMs,
      endMs: cand.endMs,
      role: role ?? cDec?.recommendedRole ?? cand.takeRole,
      reason: reason ?? cDec?.reasonSummary ?? cand.semanticNote,
      tradeoff,
    });
  };
  for (const alt of dec?.alternatives ?? []) {
    pushCandidate(alt.selectId, alt.reason, alt.tradeoff, alt.relation);
  }
  for (const cid of group?.alternativeSelectIds ?? []) {
    pushCandidate(cid, '同比较组备选镜头');
  }
  for (const cid of group?.candidateSelectIds ?? []) {
    pushCandidate(cid, '同比较组候选镜头');
  }
  return out;
}

function collectProtectedSpans(sel: SelectItem, shot?: ShotRecord): Array<{ startMs: number; endMs: number }> {
  const spans: Array<{ startMs: number; endMs: number }> = [
    ...(sel.protectedRanges ?? []),
    ...(sel.explicitProtectedRanges ?? []),
  ];
  for (const r of [
    shot?.userProtectedRange,
    sel.protectDialogue ? shot?.bestDialogueRange : undefined,
    shot?.bestActionRange,
  ]) {
    if (r && r.endMs > sel.startMs && r.startMs < sel.endMs) {
      spans.push({ startMs: r.startMs, endMs: r.endMs });
    }
  }
  const uniq = new Map<string, { startMs: number; endMs: number }>();
  for (const s of spans) {
    if (s.endMs > s.startMs) uniq.set(`${s.startMs}:${s.endMs}`, { startMs: s.startMs, endMs: s.endMs });
  }
  return [...uniq.values()];
}

function assertRangeValidAndUnclipped(
  sel: SelectItem,
  asset: SelectsCompilerAsset,
  inMs: number,
  outMs: number,
  protectedSpans: Array<{ startMs: number; endMs: number }>,
) {
  if (outMs <= inMs) {
    throw Error(`精选 ${sel.selectId} 裁剪区间无效 [${inMs}, ${outMs}]ms`);
  }
  const minBound = Math.max(0, sel.paddedStartMs);
  const maxBound = Math.min(asset.durationMs > 0 ? asset.durationMs + 5 : sel.paddedEndMs, sel.paddedEndMs);
  if (inMs < minBound || outMs > maxBound) {
    throw Error(`精选 ${sel.selectId} 裁剪 [${inMs}, ${outMs}]ms 超出可用句柄边界 [${minBound}, ${maxBound}]ms`);
  }
  for (const prot of protectedSpans) {
    if (prot.endMs <= sel.startMs || prot.startMs >= sel.endMs) continue;
    const reqStart = Math.max(minBound, prot.startMs);
    const reqEnd = Math.min(maxBound, prot.endMs);
    if (inMs > reqStart || outMs < reqEnd) {
      throw Error(
        `精选 ${sel.selectId} 的裁剪 [${inMs}, ${outMs}]ms 会截断受保护动作/对白区间 [${reqStart}, ${reqEnd}]ms`,
      );
    }
  }
}

export function compileSelectsPlan(
  base: ProjectDocument,
  rawPlan: EditPlan,
  ctx: SelectsCompileContext,
): CompileSelectsResult {
  const plan = { ...rawPlan, ...normalizeDirective(rawPlan) };
  if (base.id !== plan.projectId) {
    throw Error('计划不属于该工程');
  }
  const offset = Math.round(getProjectDuration(base) * 1000);
  const b = plan.brief;
  if (b.aspectRatio && b.aspectRatio !== 'custom' && b.aspectRatio !== base.aspectRatio) {
    if (offset > 0) {
      throw Error('已有非空时间轴画幅与初剪目标不一致，拒绝静默修改画幅或清空轨道');
    }
    if (!ctx.allowReframe && !b.allowReframe) {
      throw Error('已有工程画幅与初剪目标不一致，请使用独立目标画幅工程或显式允许重定画幅');
    }
  }
  const doc: ProjectDocument = {
    ...base,
    tracks: [...base.tracks],
    markers: [...(base.markers ?? [])],
  };
  if (!offset && b.aspectRatio && b.aspectRatio !== 'custom' && (ctx.allowReframe || b.allowReframe) && doc.aspectRatio !== b.aspectRatio) {
    doc.aspectRatio = b.aspectRatio;
    doc.width = b.aspectRatio === '16:9' ? 1920 : b.aspectRatio === '4:3' ? 1440 : 1080;
    doc.height = b.aspectRatio === '9:16' ? 1920 : 1080;
  }

  const pid = plan.planId;
  const assetMap = new Map(ctx.assets.map((a) => [a.assetId, a]));
  const shotMap = new Map((ctx.shots ?? []).map((s) => [s.shotId, s]));
  const selMap = new Map(ctx.selects.map((s) => [s.selectId, s]));
  const decManifest = ctx.decisionsManifest ?? null;
  const decBySelect = new Map<string, StructuredShotDecision>();
  for (const d of decManifest?.decisions ?? []) {
    decBySelect.set(d.selectId, d);
  }
  const groupById = new Map<string, TakeComparisonGroup>(
    (decManifest?.comparisonGroups ?? []).map((g) => [g.comparisonGroupId, g]),
  );
  const groupBySelect = new Map<string, TakeComparisonGroup>();
  for (const g of decManifest?.comparisonGroups ?? []) {
    for (const sid of [...g.candidateSelectIds, ...g.primarySelectIds, ...g.alternativeSelectIds, ...(g.humanPrimarySelectIds ?? [])]) {
      if (!groupBySelect.has(sid)) groupBySelect.set(sid, g);
    }
  }
  const eventById = new Map<string, NarrativeEvent>((decManifest?.events ?? []).map((e) => [e.eventId, e]));

  const validateSelectEligibility = (selId: string, roleLabel: '画面' | '音频'): {
    sel: SelectItem;
    asset: SelectsCompilerAsset;
    dec?: StructuredShotDecision;
    group?: TakeComparisonGroup;
    effectiveDecision?: StructuredShotDecision['decisionType'];
  } => {
    const sel = selMap.get(selId);
    if (!sel) throw Error(`${roleLabel}精选不存在：${selId}`);
    if (sel.stale || sel.validity === 'invalidated_source_changed') {
      throw Error(`精选 ${selId} 已失效（源素材已变更），拒绝使用旧判断`);
    }
    const asset = assetMap.get(sel.assetId);
    if (!asset || asset.sourceHash !== sel.sourceHash || asset.sourcePath !== sel.sourcePath) {
      throw Error(`精选 ${selId} 对应源素材 ${sel.assetId} 已变化或缺失，请先重新校验`);
    }
    const dec = decBySelect.get(selId);
    const effectiveDecision = dec?.humanOverride?.decision ?? dec?.decisionType;
    if (sel.humanDecision === 'exclude' || effectiveDecision === 'excluded') {
      throw Error(`精选 ${selId} 已被排除，禁止编入初剪时间轴`);
    }
    if (dec && !dec.humanLocked && !dec.humanOverride) {
      if (
        dec.validity === 'invalidated_evidence_revoked' ||
        dec.validity === 'invalidated_source_changed' ||
        dec.validity === 'stale_selects'
      ) {
        throw Error(`精选 ${selId} 对应决策 ${dec.decisionId} 已失效（${dec.validity}），禁止使用旧 AI 判断`);
      }
      if ((dec.factLevel === 'UNVERIFIED' || dec.factLevel === 'STALE') && !ctx.allowUnverified) {
        throw Error(`精选 ${selId} 尚未有有效确认证据（${dec.factLevel}）`);
      }
    }
    const group =
      (dec?.comparisonGroupId ? groupById.get(dec.comparisonGroupId) : undefined) ?? groupBySelect.get(selId);
    if (group?.humanLocked && group.humanPrimarySelectIds?.length && !group.humanPrimarySelectIds.includes(selId)) {
      if (group.candidateSelectIds.includes(selId) && !group.complementarySelectIds.includes(selId)) {
        throw Error(`比较组 ${group.comparisonGroupId} 已人工锁定主选 [${group.humanPrimarySelectIds.join(', ')}]，禁止改用 ${selId}`);
      }
    }
    return { sel, asset, dec, group, effectiveDecision };
  };

  const main = makeTrack(`${pid}-main`, `${plan.variant} 主轨`, 'video');
  const over = makeTrack(`${pid}-over`, `${plan.variant} 叠加`, 'overlay');
  const voices = makeTrack(`${pid}-voices`, `${plan.variant} 对白音轨`, 'audio', 'dialogue');
  const ambience = makeTrack(`${pid}-amb`, `${plan.variant} 环境声`, 'audio', 'ambience');

  const warnings: string[] = [...plan.warnings];
  const decisions: CompiledSelectDecision[] = [];
  const usedVisualSelects = new Set<string>();
  const usedAudioSelects = new Set<string>();
  const selectedFilter = ctx.selection ? new Set(ctx.selection) : null;
  const unmatched = new Set(ctx.selection);
  if (selectedFilter?.size === 0) throw Error('初剪选区不能为空');

  let atMs = offset;
  let clipCounter = 0;

  for (const ch of plan.chapters) {
    const rawEntries: RoughCutEntry[] = ch.entries?.length
      ? ch.entries
      : (ch.selectIds ?? []).map((selectId) => ({ selectId }));
    const chapterAudioIds = ch.audioSelectIds ?? [];
    const chStartMs = atMs;
    let chapterHasSelectedVisual = false;

    for (let idx = 0; idx < rawEntries.length; idx += 1) {
      const entry = rawEntries[idx];
      const entryId = entry.entryId ?? `${ch.id}-e${idx}-${entry.selectId}`;
      unmatched.delete(ch.id);
      unmatched.delete(entry.selectId);
      unmatched.delete(entryId);
      if (
        selectedFilter &&
        !selectedFilter.has(ch.id) &&
        !selectedFilter.has(entry.selectId) &&
        !selectedFilter.has(entryId)
      ) {
        continue;
      }
      const { sel, asset, dec, group, effectiveDecision } = validateSelectEligibility(entry.selectId, '画面');
      const shot = sel.shotId ? shotMap.get(sel.shotId) : undefined;
      const protSpans = collectProtectedSpans(sel, shot);
      const inMs = entry.startMs ?? sel.startMs;
      const outMs = entry.endMs ?? sel.endMs;
      assertRangeValidAndUnclipped(sel, asset, inMs, outMs, protSpans);

      const durMs = outMs - inMs;
      const ev = (entry.eventId ?? dec?.eventId ?? ch.eventId) ? eventById.get(entry.eventId ?? dec?.eventId ?? ch.eventId ?? '') : undefined;

      if (asset.kind === 'audio' || entry.trackRole === 'ambience' || entry.trackRole === 'voices') {
        if (usedAudioSelects.has(sel.selectId)) {
          throw Error(`音频精选 ${sel.selectId} 在同一方案中被重复使用`);
        }
        usedAudioSelects.add(sel.selectId);
        const targetTrack = entry.trackRole === 'voices' || sel.takeRole === 'dialogue' ? voices : ambience;
        const audioClipId = `${pid}-a${++clipCounter}-${stableShortTag(entryId)}`;
        const volume = entry.volume ?? 1;
        const provenance: ClipProvenance = {
          planId: pid,
          selectId: sel.selectId,
          assetId: asset.assetId,
          sourceHash: asset.sourceHash,
          shotId: sel.shotId,
          decisionId: dec?.decisionId,
          decisionType: effectiveDecision,
          eventId: ev?.eventId ?? entry.eventId ?? dec?.eventId,
          eventName: ev?.name ?? sel.eventGroup,
          comparisonGroupId: entry.comparisonGroupId ?? group?.comparisonGroupId,
          role: entry.role ?? dec?.recommendedRole ?? sel.takeRole,
          reason: entry.reason ?? dec?.reasonSummary ?? sel.semanticNote ?? '独立音频精选区间',
          inMs,
          outMs,
          protectedRanges: protSpans,
          verificationState: sel.verificationState,
        };
        const aClip = defaultClipForDoc(doc, {
          id: audioClipId,
          type: 'audio',
          name: `${ch.name} · ${sel.selectId}`,
          src: sel.sourcePath,
          at: atMs / 1000,
          inPoint: inMs / 1000,
          outPoint: outMs / 1000,
          speed: 1,
          volume,
          origin: 'AI_SUGGESTED',
          shotGroup: ch.id,
          provenance,
        });
        targetTrack.clips.push(aClip);
        decisions.push({
          chapterId: ch.id,
          shotId: sel.shotId ?? sel.assetId,
          selectId: sel.selectId,
          assetId: asset.assetId,
          decisionId: dec?.decisionId,
          eventId: provenance.eventId,
          comparisonGroupId: provenance.comparisonGroupId,
          clipId: audioClipId,
          trackId: targetTrack.id,
          role: provenance.role ?? 'Ambience',
          kind: 'audio',
          atMs,
          startMs: inMs,
          endMs: outMs,
          durationMs: durMs,
          volume,
          reason: provenance.reason ?? '独立音频精选区间',
        });
        continue;
      }

      if (usedVisualSelects.has(sel.selectId)) {
        throw Error(`精选 ${sel.selectId} 在同一初剪方案中不允许重复使用`);
      }
      usedVisualSelects.add(sel.selectId);
      chapterHasSelectedVisual = true;

      const isOverlay = entry.trackRole === 'overlay';
      const targetTrack = isOverlay ? over : main;
      const clipId = `${pid}-v${++clipCounter}-${stableShortTag(entryId)}`;
      const aspectMismatch =
        asset.height > 0 &&
        doc.height > 0 &&
        Math.abs(asset.width / asset.height - doc.width / doc.height) > 0.15;
      const objectFit = entry.objectFit ?? 'contain';
      if (aspectMismatch && objectFit === 'contain') {
        warnings.push(`片段 ${sel.selectId} (${asset.width}x${asset.height}) 与工程 (${doc.width}x${doc.height}) 画幅不同，已采用 contain 保留完整画面`);
      }
      const hasIndependentAudio = Boolean(entry.audioSelectId) || (chapterAudioIds.length > 0 && idx === 0 && b.preferNaturalSound !== true);
      const volume = entry.volume ?? (entry.audioSelectId ? 0 : asset.hasAudio ? 1 : 0);
      const muted = Boolean(entry.audioSelectId) || (!asset.hasAudio && volume === 0);

      const alternatives = buildAlternatives(sel, dec, group, selMap, assetMap, decBySelect, shotMap);
      const provenance: ClipProvenance = {
        planId: pid,
        selectId: sel.selectId,
        audioSelectId: entry.audioSelectId,
        assetId: asset.assetId,
        sourceHash: asset.sourceHash,
        shotId: sel.shotId,
        decisionId: dec?.decisionId,
        decisionType: effectiveDecision,
        eventId: ev?.eventId ?? entry.eventId ?? dec?.eventId,
        eventName: ev?.name ?? sel.eventGroup,
        comparisonGroupId: entry.comparisonGroupId ?? group?.comparisonGroupId,
        role: entry.role ?? dec?.recommendedRole ?? sel.takeRole,
        reason: entry.reason ?? dec?.reasonSummary ?? sel.semanticNote ?? sel.aestheticNote ?? '按精选区间直编译',
        inMs,
        outMs,
        protectedRanges: protSpans,
        alternatives,
        verificationState: sel.verificationState,
      };

      const placementMs = isOverlay ? chStartMs : atMs;
      const vClip = defaultClipForDoc(doc, {
        id: clipId,
        type: asset.kind === 'image' ? 'image' : 'video',
        name: `${ch.name} · ${sel.selectId}`,
        src: sel.sourcePath,
        at: placementMs / 1000,
        inPoint: inMs / 1000,
        outPoint: outMs / 1000,
        speed: 1,
        volume,
        muted,
        origin: 'AI_SUGGESTED',
        shotGroup: `${pid}-g${clipCounter}`,
        provenance,
      });
      vClip.transform.objectFit = objectFit;
      targetTrack.clips.push(vClip);
      decisions.push({
        chapterId: ch.id,
        shotId: sel.shotId ?? sel.assetId,
        selectId: sel.selectId,
        audioSelectId: entry.audioSelectId,
        assetId: asset.assetId,
        decisionId: dec?.decisionId,
        eventId: provenance.eventId,
        comparisonGroupId: provenance.comparisonGroupId,
        clipId,
        trackId: targetTrack.id,
        role: provenance.role ?? (isOverlay ? 'B-Roll' : 'A-Roll'),
        kind: isOverlay ? 'overlay' : 'added',
        atMs: placementMs,
        startMs: inMs,
        endMs: outMs,
        durationMs: durMs,
        objectFit,
        volume,
        reason: provenance.reason ?? '按精选区间直编译',
      });

      if (entry.audioSelectId) {
        const aRes = validateSelectEligibility(entry.audioSelectId, '音频');
        if (!usedAudioSelects.has(aRes.sel.selectId)) {
          usedAudioSelects.add(aRes.sel.selectId);
          const aShot = aRes.sel.shotId ? shotMap.get(aRes.sel.shotId) : undefined;
          const aProt = collectProtectedSpans(aRes.sel, aShot);
          assertRangeValidAndUnclipped(aRes.sel, aRes.asset, aRes.sel.startMs, aRes.sel.endMs, aProt);
          const aDurMs = aRes.sel.endMs - aRes.sel.startMs;
          const aTrack = aRes.sel.takeRole === 'dialogue' ? voices : ambience;
          const aClipId = `${pid}-pa${++clipCounter}-${stableShortTag(aRes.sel.selectId)}`;
          const aProv: ClipProvenance = {
            planId: pid,
            selectId: aRes.sel.selectId,
            assetId: aRes.asset.assetId,
            sourceHash: aRes.asset.sourceHash,
            shotId: aRes.sel.shotId,
            decisionId: aRes.dec?.decisionId,
            eventId: provenance.eventId,
            role: aRes.dec?.recommendedRole ?? aRes.sel.takeRole,
            reason: `配对独立音频精选 ${aRes.sel.selectId}`,
            inMs: aRes.sel.startMs,
            outMs: aRes.sel.endMs,
            protectedRanges: aProt,
            verificationState: aRes.sel.verificationState,
          };
          aTrack.clips.push(
            defaultClipForDoc(doc, {
              id: aClipId,
              type: 'audio',
              name: `${ch.name} · 声 ${aRes.sel.selectId}`,
              src: aRes.sel.sourcePath,
              at: placementMs / 1000,
              inPoint: aRes.sel.startMs / 1000,
              outPoint: aRes.sel.endMs / 1000,
              speed: 1,
              volume: 1,
              origin: 'AI_SUGGESTED',
              shotGroup: vClip.shotGroup,
              provenance: aProv,
            }),
          );
          decisions.push({
            chapterId: ch.id,
            shotId: aRes.sel.shotId ?? aRes.sel.assetId,
            selectId: aRes.sel.selectId,
            assetId: aRes.asset.assetId,
            decisionId: aRes.dec?.decisionId,
            eventId: provenance.eventId,
            clipId: aClipId,
            trackId: aTrack.id,
            role: 'Ambience',
            kind: 'audio',
            atMs: placementMs,
            startMs: aRes.sel.startMs,
            endMs: aRes.sel.endMs,
            durationMs: aDurMs,
            volume: 1,
            reason: aProv.reason!,
          });
        }
      }

      if (!isOverlay) {
        if (hasIndependentAudio && !entry.audioSelectId && b.preferNaturalSound === false) {
          vClip.muted = true;
          vClip.volume = 0;
        }
        atMs += durMs;
      }
    }

    if (chapterHasSelectedVisual || (!selectedFilter && chapterAudioIds.length > 0)) {
      let audioAtMs = chStartMs;
      for (const aSelId of chapterAudioIds) {
        if (usedAudioSelects.has(aSelId)) continue;
        const aRes = validateSelectEligibility(aSelId, '音频');
        usedAudioSelects.add(aSelId);
        const aShot = aRes.sel.shotId ? shotMap.get(aRes.sel.shotId) : undefined;
        const aProt = collectProtectedSpans(aRes.sel, aShot);
        assertRangeValidAndUnclipped(aRes.sel, aRes.asset, aRes.sel.startMs, aRes.sel.endMs, aProt);
        const aDurMs = aRes.sel.endMs - aRes.sel.startMs;
        const aTrack = aRes.sel.takeRole === 'dialogue' ? voices : ambience;
        const aClipId = `${pid}-ca${++clipCounter}-${stableShortTag(aRes.sel.selectId)}`;
        const aProv: ClipProvenance = {
          planId: pid,
          selectId: aRes.sel.selectId,
          assetId: aRes.asset.assetId,
          sourceHash: aRes.asset.sourceHash,
          shotId: aRes.sel.shotId,
          decisionId: aRes.dec?.decisionId,
          eventId: ch.eventId ?? aRes.dec?.eventId,
          role: aRes.dec?.recommendedRole ?? aRes.sel.takeRole,
          reason: aRes.dec?.reasonSummary ?? aRes.sel.semanticNote ?? '章节独立声音精选',
          inMs: aRes.sel.startMs,
          outMs: aRes.sel.endMs,
          protectedRanges: aProt,
          verificationState: aRes.sel.verificationState,
        };
        aTrack.clips.push(
          defaultClipForDoc(doc, {
            id: aClipId,
            type: 'audio',
            name: `${ch.name} · 声 ${aRes.sel.selectId}`,
            src: aRes.sel.sourcePath,
            at: audioAtMs / 1000,
            inPoint: aRes.sel.startMs / 1000,
            outPoint: aRes.sel.endMs / 1000,
            speed: 1,
            volume: 1,
            origin: 'AI_SUGGESTED',
            shotGroup: ch.id,
            provenance: aProv,
          }),
        );
        decisions.push({
          chapterId: ch.id,
          shotId: aRes.sel.shotId ?? aRes.sel.assetId,
          selectId: aRes.sel.selectId,
          assetId: aRes.asset.assetId,
          decisionId: aRes.dec?.decisionId,
          eventId: aProv.eventId,
          clipId: aClipId,
          trackId: aTrack.id,
          role: aProv.role ?? 'Ambience',
          kind: 'audio',
          atMs: audioAtMs,
          startMs: aRes.sel.startMs,
          endMs: aRes.sel.endMs,
          durationMs: aDurMs,
          volume: 1,
          reason: aProv.reason ?? '章节独立声音精选',
        });
        audioAtMs += aDurMs;
      }
    }
  }

  if (unmatched.size) throw Error('未知初剪选区：' + [...unmatched].join(', '));
  if (!main.clips.length || atMs <= offset) throw Error('初剪没有有效主画面，拒绝空片');
  const missingRequired = new Set<string>();
  {
    const mandatoryIds = new Set<string>(b.mandatorySelectIds ?? []);
    for (const sel of ctx.selects) {
      if (sel.mustInclude) mandatoryIds.add(sel.selectId);
    }
    for (const g of decManifest?.comparisonGroups ?? []) {
      if (g.humanLocked && g.humanPrimarySelectIds?.length) {
        for (const sid of g.humanPrimarySelectIds) {
          const s = selMap.get(sid);
          if (s && !s.stale && s.humanDecision !== 'exclude') mandatoryIds.add(sid);
        }
      }
    }
    for (const d of decManifest?.decisions ?? []) {
      const eff = d.humanOverride?.decision ?? d.decisionType;
      if (d.humanLocked && eff === 'preferred') {
        const s = selMap.get(d.selectId);
        if (s && !s.stale && s.humanDecision !== 'exclude') mandatoryIds.add(d.selectId);
      }
    }
    const missing = [...mandatoryIds].filter((id) => !usedVisualSelects.has(id) && !usedAudioSelects.has(id));
    if (missing.length > 0) {
      const message = '明确必用精选未编入初剪方案，拒绝静默遗漏：' + missing.join(', ');
      if (!ctx.partialPreview || !selectedFilter) throw Error(message);
      warnings.push('仅供局部试看，不可提交。' + message);
      missing.forEach(id => missingRequired.add(id));
    }
    // 主轨串行累加；叠加画面和音轨可并行，不能重复计时。
    let serialMs = 0, parallelMs = 0;
    for (const id of mandatoryIds) {
      const sel = selMap.get(id);
      if (!sel) throw Error('必用精选不存在：' + id);
      const row = decisions.find(d => d.selectId === id);
      if (!row) continue;
      if (row.kind === 'audio' && assetMap.get(sel.assetId)?.kind !== 'audio' && sel.takeRole !== 'ambience' && sel.takeRole !== 'dialogue') throw Error('不能仅使用必用画面的声音：' + id);
      if (row.startMs > sel.startMs || row.endMs < sel.endMs) throw Error('不能裁掉必用区间：' + id);
      if (row.kind === 'added') serialMs += row.durationMs;
      else parallelMs = Math.max(parallelMs, row.durationMs);
    }
    const minimumMs = Math.max(serialMs, parallelMs);
    if (minimumMs > Math.round(b.targetDurationSec * 1000)) {
      throw Error('必用内容至少需要 ' + minimumMs + 'ms，超过目标时长，请延长目标或调整必用范围');
    }
  }

  const tracks = [over, main, voices, ambience].filter((t) => t.clips.length > 0);
  if (tracks.some((t) => base.tracks.some((old) => old.id === t.id))) {
    throw Error('该计划轨道已存在，请刷新');
  }
  doc.tracks = [...tracks, ...doc.tracks];
  if (offset > 0) warnings.push('非空工程：在末尾追加新轨，不覆盖原有剪辑');

  const unusedDetails: UnusedSelectInfo[] = [];
  for (const sel of ctx.selects) {
    if (usedVisualSelects.has(sel.selectId) || usedAudioSelects.has(sel.selectId)) continue;
    const dec = decBySelect.get(sel.selectId);
    const eff = dec?.humanOverride?.decision ?? dec?.decisionType;
    if (missingRequired.has(sel.selectId)) {
      unusedDetails.push({ selectId: sel.selectId, assetId: sel.assetId, shotId: sel.shotId,
        eventGroup: sel.eventGroup, startMs: sel.startMs, endMs: sel.endMs, humanDecision: sel.humanDecision,
        status: 'mandatory_missing', reason: '必用镜头不在当前选区，仅供试看，不能提交' });
      continue;
    }
    const status: UnusedSelectInfo['status'] =
      sel.stale || sel.validity === 'invalidated_source_changed'
        ? 'stale'
        : sel.humanDecision === 'exclude' || eff === 'excluded'
          ? 'excluded'
          : eff === 'alternative' || eff === 'fallback'
            ? 'alternative_not_chosen'
            : 'kept_reserve_not_included';
    const reason =
      status === 'stale'
        ? '源素材已变更，精选失效'
        : status === 'excluded'
          ? sel.humanNote ?? dec?.reasonSummary ?? '已明确排除'
          : status === 'alternative_not_chosen'
            ? dec?.reasonSummary ?? '作为备选镜头保留，未替换主选入片'
            : '普通保留候选，当前版本未强制入片';
    unusedDetails.push({
      selectId: sel.selectId,
      assetId: sel.assetId,
      shotId: sel.shotId,
      eventGroup: sel.eventGroup,
      startMs: sel.startMs,
      endMs: sel.endMs,
      humanDecision: sel.humanDecision,
      status,
      reason,
    });
  }

  return {
    doc,
    decisions,
    warnings,
    durationMs: atMs - offset,
    offsetMs: offset,
    trackCount: tracks.length,
    added: tracks.reduce((n, t) => n + t.clips.length, 0),
    unused: unusedDetails.map((u) => u.selectId),
    unusedDetails,
  };
}
