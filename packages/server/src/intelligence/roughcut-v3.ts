import { serializeFilmHtml, type ProjectDocument } from '@vlogcut/core';
import {
  compileSelectsPlan,
  type CreativeBrief,
  type Directive,
  type EditPlan,
  type SelectItem,
} from '@vlogcut/core/intelligence';
import { loadLiveDecisionsContext } from './decisions.js';
import { currentSource, manifest, readShots, type Asset } from './library.js';
import { project, variants } from './plans.js';
import { Vault, digest, shortId } from './vault.js';

export function assertTimelineWritable(v: Vault) {
  const activeId = v.get<string | null>('director/active', null);
  if (!activeId) return;
  const session = v.get<{ workflowMode?: string; stage?: string } | null>('director/' + activeId, null);
  if (!session) return;
  if (session.stage === 'COMPLETED' || session.stage === 'CANCELLED') return;
  if (session.workflowMode === 'INSPECT_ONLY' || session.workflowMode === 'SELECTS') {
    throw Error(`当前导演模式为 ${session.workflowMode}，禁止修改正式时间轴`);
  }
}

export function isSelectsDirective(d?: Directive | EditPlan): boolean {
  if (!d) return false;
  if ('mode' in d && d.mode === 'selects') return true;
  return d.chapters.some((c) => (c.selectIds?.length ?? 0) > 0 || (c.entries?.length ?? 0) > 0);
}

function inferAssetKind(a: Asset): 'video' | 'image' | 'audio' {
  if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(a.sourcePath)) return 'image';
  if (a.meta.hasVideo) return 'video';
  if (a.meta.hasAudio) return 'audio';
  return 'image';
}

export function collectAssetHashesForPlan(v: Vault, plan: Directive, selects: SelectItem[]): Record<string, string> {
  const m = manifest(v);
  const selMap = new Map(selects.map((s) => [s.selectId, s]));
  const assetById = new Map(m.assets.map((a) => [a.assetId, a]));
  const hashes: Record<string, string> = {};
  for (const ch of plan.chapters) {
    const ids = [
      ...(ch.selectIds ?? []),
      ...(ch.audioSelectIds ?? []),
      ...(ch.entries ?? []).flatMap((e) => (e.audioSelectId ? [e.selectId, e.audioSelectId] : [e.selectId])),
    ];
    for (const sid of ids) {
      const sel = selMap.get(sid);
      const asset = sel ? assetById.get(sel.assetId) : undefined;
      if (asset) hashes[asset.assetId] = asset.sourceHash;
    }
  }
  return hashes;
}

export function buildTechnicalSelectsDirective(
  v: Vault,
  briefInput: CreativeBrief,
  live: Awaited<ReturnType<typeof loadLiveDecisionsContext>>,
): Directive {
  const m = manifest(v);
  const assetMap = new Map(m.assets.map((a) => [a.assetId, a]));
  const decBySel = new Map(live.storedDec.decisions.map((d) => [d.selectId, d]));
  const validSelects = live.liveSelects.filter((sel) => {
    if (sel.stale || sel.validity === 'invalidated_source_changed') return false;
    if (sel.humanDecision === 'exclude') return false;
    const dec = decBySel.get(sel.selectId);
    const eff = dec?.humanOverride?.decision ?? dec?.decisionType;
    if (eff === 'excluded') return false;
    if (dec && !dec.humanLocked && !dec.humanOverride) {
      if (
        dec.validity === 'invalidated_evidence_revoked' ||
        dec.validity === 'invalidated_source_changed' ||
        dec.validity === 'stale_selects'
      ) {
        return false;
      }
    }
    return assetMap.has(sel.assetId);
  });

  if (validSelects.length === 0) {
    throw Error('当前没有可用于初剪的有效精选（均已排除、失效或缺失）');
  }

  const events = [...live.storedDec.events].sort(
    (a, b) => (a.humanOrder ?? a.narrativeOrder) - (b.humanOrder ?? b.narrativeOrder),
  );
  const groupLockedPrimary = new Set<string>();
  const groupExcludedByPrimary = new Set<string>();
  for (const g of live.storedDec.comparisonGroups) {
    const chosen = g.humanLocked && g.humanPrimarySelectIds?.length ? g.humanPrimarySelectIds : g.primarySelectIds;
    if (chosen.length > 0) {
      for (const sid of chosen) groupLockedPrimary.add(sid);
      for (const alt of g.alternativeSelectIds) {
        if (!chosen.includes(alt)) groupExcludedByPrimary.add(alt);
      }
    }
  }

  const validIds = new Set(validSelects.map((s) => s.selectId));
  const used = new Set<string>();
  const chapters: Directive['chapters'] = [];

  for (const ev of events) {
    const rawVisual = ev.selectIds.filter(
      (sid) =>
        validIds.has(sid) &&
        !used.has(sid) &&
        (!groupExcludedByPrimary.has(sid) || groupLockedPrimary.has(sid) || validSelects.find((x) => x.selectId === sid)?.mustInclude),
    );
    const rawAudio = ev.audioSelectIds.filter((sid) => validIds.has(sid) && !used.has(sid));
    if (rawVisual.length === 0 && rawAudio.length === 0) continue;
    for (const sid of [...rawVisual, ...rawAudio]) used.add(sid);
    chapters.push({
      id: ev.eventId,
      name: ev.name,
      eventId: ev.eventId,
      selectIds: rawVisual.length ? rawVisual : undefined,
      audioSelectIds: rawAudio.length ? rawAudio : undefined,
    });
  }

  const remaining = validSelects.filter((sel) => {
    if (used.has(sel.selectId)) return false;
    const dec = decBySel.get(sel.selectId);
    const eff = dec?.humanOverride?.decision ?? dec?.decisionType;
    if (sel.mustInclude || groupLockedPrimary.has(sel.selectId) || (dec?.humanLocked && eff === 'preferred')) return true;
    if (eff === 'alternative' || eff === 'fallback' || groupExcludedByPrimary.has(sel.selectId)) return false;
    return events.length === 0;
  });

  if (remaining.length > 0) {
    const visualRem = remaining
      .filter((s) => {
        const asset = assetMap.get(s.assetId);
        return asset ? inferAssetKind(asset) !== 'audio' : false;
      })
      .map((s) => s.selectId);
    const audioRem = remaining
      .filter((s) => {
        const asset = assetMap.get(s.assetId);
        return asset ? inferAssetKind(asset) === 'audio' : false;
      })
      .map((s) => s.selectId);
    chapters.push({
      id: 'ch-selects-tech',
      name: '有效精选序列',
      selectIds: visualRem.length ? visualRem : undefined,
      audioSelectIds: audioRem.length ? audioRem : undefined,
    });
  }

  if (chapters.length === 0) {
    throw Error('未能从当前有效精选与事件生成有效章节');
  }

  return {
    chapters,
    explanation: `基于当前 ${validSelects.length} 条有效精选与 ${events.length} 个事件编排（非破坏性技术直排）`,
    organizationMode: live.storedDec.organizationMode,
  };
}

export async function compileSelectsVariant(
  v: Vault,
  p: EditPlan,
  selection?: string[],
  allowCancelled = false,
  partialPreview = false,
) {
  const row = variants(v).find((x) => x.planId === p.planId);
  if (row?.state === 'cancelled' && !allowCancelled) {
    throw Error('该初剪草稿已被取消，拒绝继续预演或应用');
  }
  const { doc, revision } = project(v);
  if (revision !== p.baseRevision) {
    throw Error('时间轴已更新，拒绝覆盖人工编辑');
  }
  const live = await loadLiveDecisionsContext(v);
  if (live.libRev !== p.libraryRevision) {
    throw Error('素材库版本已变化，请基于最新素材重新规划初剪');
  }
  if (p.sourceRevision !== undefined && live.srcState.sourceRevision !== p.sourceRevision) {
    throw Error('源素材文件发生变更或替换，精选判断已失效，请重新校验');
  }
  if (p.evidenceRevision && live.evRev !== p.evidenceRevision) {
    throw Error('证据确认/撤销状态已变化（含 evidence.ack），请读取最新版本并重新规划');
  }
  if (p.selectsRevision && live.liveSelRev !== p.selectsRevision) {
    throw Error('精选清单或人工决定已变化，请重新生成并预演初剪');
  }
  if (p.decisionRevision && live.liveDecRev !== p.decisionRevision) {
    throw Error('剪辑决策、Take 选择或比较组已变化或已失效，请重新生成并预演初剪');
  }

  const m = manifest(v);
  const assetById = new Map(m.assets.map((a) => [a.assetId, a]));
  if (p.sourceHashes) {
    for (const [assetId, expectedHash] of Object.entries(p.sourceHashes)) {
      const liveAsset = assetById.get(assetId);
      if (!liveAsset || liveAsset.sourceHash !== expectedHash) {
        throw Error(`源素材 ${assetId} 哈希已变更，请重新校验精选后再预演`);
      }
    }
  }

  const compiled = compileSelectsPlan(doc, p, {
    assets: m.assets.map((a) => ({
      assetId: a.assetId,
      kind: inferAssetKind(a),
      sourcePath: a.sourcePath,
      sourceHash: a.sourceHash,
      durationMs: a.durationMs,
      width: a.meta.width ?? 0,
      height: a.meta.height ?? 0,
      hasAudio: a.meta.hasAudio,
    })),
    shots: readShots(v),
    selects: live.liveSelects,
    decisionsManifest: live.storedDec,
    selection,
    partialPreview,
  });

  if (compiled.doc.tracks.slice(0, compiled.trackCount).some((t) => t.clips.some((c) => c.filter.lutPath))) {
    v.store.ensureBuiltinLuts(v.id);
  }

  const assetsByPath = new Map(m.assets.map((a) => [a.sourcePath, a]));
  const checked = new Set<string>();
  for (const t of compiled.doc.tracks.slice(0, compiled.trackCount)) {
    for (const c of t.clips) {
      if (!c.src) continue;
      const asset = assetsByPath.get(c.src);
      if (!asset || c.inPoint < 0 || Math.round(c.outPoint * 1000) > asset.durationMs + 5) {
        throw Error(`镜头素材缺失或入出点超界：${c.src}`);
      }
      if (!checked.has(c.src)) {
        await currentSource(v, asset);
        checked.add(c.src);
      }
    }
  }

  const baseFilmHtml = serializeFilmHtml(doc);
  const proposedFilmHtml = serializeFilmHtml(compiled.doc);
  const baseProjectHash = digest(baseFilmHtml);
  const proposedProjectHash = digest(proposedFilmHtml);
  const previewId = shortId(
    'preview',
    p.planId,
    selection ?? [],
    live.liveSelRev,
    live.liveDecRev,
    live.evRev,
    live.srcState.sourceRevision ?? '',
    proposedProjectHash,
  );

  return {
    ...compiled,
    previewId,
    baseProjectHash,
    proposedProjectHash,
    selectsRevision: live.liveSelRev,
    decisionRevision: live.liveDecRev,
    evidenceRevision: live.evRev,
    sourceRevision: live.srcState.sourceRevision,
    diff: {
      before: {
        trackCount: doc.tracks.length,
        clipCount: doc.tracks.reduce((n, t) => n + t.clips.length, 0),
        durationMs: compiled.offsetMs,
        projectHash: baseProjectHash,
      },
      after: {
        trackCount: compiled.doc.tracks.length,
        clipCount: compiled.doc.tracks.reduce((n, t) => n + t.clips.length, 0),
        durationMs: compiled.offsetMs + compiled.durationMs,
        projectHash: proposedProjectHash,
      },
      addedClips: compiled.added,
      addedTracks: compiled.trackCount,
    },
  };
}

export function diffProjectSummary(base: ProjectDocument, proposed: ProjectDocument, offsetMs: number, durationMs: number, added: number, trackCount: number) {
  const baseHash = digest(serializeFilmHtml(base));
  const proposedHash = digest(serializeFilmHtml(proposed));
  return {
    baseProjectHash: baseHash,
    proposedProjectHash: proposedHash,
    diff: {
      before: {
        trackCount: base.tracks.length,
        clipCount: base.tracks.reduce((n, t) => n + t.clips.length, 0),
        durationMs: offsetMs,
        projectHash: baseHash,
      },
      after: {
        trackCount: proposed.tracks.length,
        clipCount: proposed.tracks.reduce((n, t) => n + t.clips.length, 0),
        durationMs: offsetMs + durationMs,
        projectHash: proposedHash,
      },
      addedClips: added,
      addedTracks: trackCount,
    },
  };
}
