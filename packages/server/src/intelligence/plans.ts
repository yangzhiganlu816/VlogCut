import { evidenceForDirector, type Review } from './watch.js';
import { treatmentPrompt, structurePrompt } from '@vlogcut/core/intelligence';
import { compose, type Turn } from './context.js';
import fs from 'node:fs';
import path from 'node:path';
import { parseFilmHtml, serializeFilmHtml } from '@vlogcut/core';
import { revisionOf } from '@vlogcut/core/token-optimizer';
import {
  assertMusic,
  compilePlan,
  storyOrder,
  directive,
  description,
  type CreativeBrief,
  type EditPlan,
  type Directive,
  type StyleSettings,
} from '@vlogcut/core/intelligence';
import { audioRhythm } from '@vlogcut/media';
import { Vault, shortId, digest } from './vault.js';
import { manifest, currentSource, libraryRevision, readShots, transcripts, assetFor } from './library.js';
import { loadLiveDecisionsContext } from './decisions.js';
import { readStoredManifest } from './selects.js';
import {
  assertTimelineWritable,
  buildTechnicalSelectsDirective,
  collectAssetHashesForPlan,
  compileSelectsVariant,
  diffProjectSummary,
  isSelectsDirective,
} from './roughcut-v3.js';
import { pending } from './vision.js';
export interface Profile {
  id: string;
  name: string;
  settings: StyleSettings;
  revision: string;
  metrics?: unknown;
  source: string;
  feedback?: Record<string, number>;
}
export function project(v: Vault) {
  const html = fs.readFileSync(path.join(v.project, 'film.html'), 'utf8');
  return { doc: parseFilmHtml(html, { id: v.id }), revision: revisionOf(html) };
}
export function getPlan(v: Vault, id: string) {
  const p = v.get<EditPlan | null>('plans/' + id, null);
  if (!p) throw Error('未找到草稿');
  return p;
}
export function getStyle(v: Vault, id?: string) {
  if (!id) return;
  const p = v.get<Profile | null>('styles/' + id, null);
  if (!p) throw Error('风格已删除，请重新选择');
  return p;
}
export function variants(v: Vault) {
  return v.get<
    {
      planId: string;
      variant: string;
      explanation: string;
      state: string;
      revision?: string;
      previewId?: string;
      mode?: 'shots' | 'selects';
      chapters: number;
    }[]
  >('variants', []);
}
export function requestStory(v: Vault, brief: CreativeBrief, mode: string) {
  const { doc, revision } = project(v);
  const rows = Object.fromEntries(
    doc.tracks.flatMap((t) =>
      t.clips.map((c) => [c.id, [t.id, c.at, c.duration, c.inPoint, c.speed, c.overrides]]),
    ),
  );
  const last = v.get<Record<string, unknown>>('turns/timeline', {});
  const delta = {
    changed: Object.entries(rows).filter(([id, x]) => digest(x) !== digest(last[id] ?? null)),
    removed: Object.keys(last).filter((k) => !Object.hasOwn(rows, k)),
  };
  const request = { brief, mode, revision, libraryRevision: libraryRevision(v), delta };
  const taskId = shortId('story', request);
  const history = v.get<Turn[]>('turns/history', []);
  v.put('request', { ...request, taskId, history, rows });
  return {
    taskId,
    status: 'waiting-agent',
    pending: pending(v).length,
    instruction: `工程 ${v.id}，请用 vlog_read 查询 session.resume、vision.pending 和 vision.evidence，检查镜头并通过 vlog_write vision.submit 回写。再依据请求 ${taskId} 提交 story.create 的 chapters、explanation 和 brief。仅预演，不自动应用。`,
  };
}
export async function storyInput(v: Vault) {
  const request = v.get<{
    brief: CreativeBrief;
    treatment?: string;
    proxyIds?: string[];
    review?: Review;
    libraryRevision: string;
    taskId: string;
    delta: unknown;
    history: Turn[];
  } | null>('request', null);
  if (!request) throw Error('请先提交创作需求');
  const snapshot = v.get('request', { revision: '' });
  if (snapshot.revision !== project(v).revision) throw Error('时间轴已变化，请重新提交需求');
  if (request.libraryRevision !== libraryRevision(v)) throw Error('索引已变化，请重新提交需求');
  const { image, mapping } =
    request.treatment && !request.review ? {} : await evidenceForDirector(v, request.review);
  const stage = request.review
    ? '审片：根据试看和质检只优化一次，不改选片范围。' + JSON.stringify(request.review)
    : request.treatment
      ? '编译'
      : '构思';
  const proxyIds = request.proxyIds ?? (Array.isArray(mapping) ? mapping.map((item) => String(item.id)) : []);
  const shots = readShots(v)
    .filter((s) => (s.status === 'confirmed' || proxyIds.includes(s.assetId)) && !s.excluded)
    .map((s) => [
      s.shotId,
      s.durationMs,
      description({ ...s, sourcePath: '' }),
      s.assetId,
      s.startMs,
      s.quality?.stableRanges?.slice(0, 6),
    ]);
  if (!shots.length) throw Error('请先完成镜头语义核查');
  return {
    taskId: request.taskId,
    kind: 'text' as const,
    image,
    proxyIds,
    ...compose(
      request.brief.genre,
      shots.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      {
        selection: request.brief.selectionContext,
        delta: request.delta,
        history: request.history,
        instruction: JSON.stringify({
          stage,
          task: request.treatment ? structurePrompt : treatmentPrompt,
          treatment: request.treatment,
          brief: request.brief,
          mapping,
          index: 'shotId,时长毫秒,描述,assetId,源起点毫秒,稳定段',
        }),
      },
    ),
  };
}
export async function generate(
  v: Vault,
  brief: CreativeBrief,
  mode: string,
  multiple: boolean,
  provided?: Directive,
  options?: { expectedSelectsRevision?: string; expectedDecisionRevision?: string },
) {
  if (!manifest(v).assets.some((a) => a.meta.hasVideo)) throw Error('请先导入并索引可用画面');
  const storedSelects = readStoredManifest(v);
  const useSelects = isSelectsDirective(provided) || (!provided && mode === 'technical' && storedSelects.items.length > 0);
  if (!provided && mode !== 'technical') return requestStory(v, brief, mode);

  if (useSelects) {
    const live = await loadLiveDecisionsContext(v);
    if (options?.expectedSelectsRevision && options.expectedSelectsRevision !== live.liveSelRev) {
      throw Error(`精选清单版本已变化（期望 ${options.expectedSelectsRevision}，当前 ${live.liveSelRev}），请先刷新 selects.get`);
    }
    if (options?.expectedDecisionRevision && options.expectedDecisionRevision !== live.liveDecRev) {
      throw Error(`决策版本已变化（期望 ${options.expectedDecisionRevision}，当前 ${live.liveDecRev}），请先刷新 decisions.get`);
    }
    const { revision } = project(v);
    const profile = getStyle(v, brief.styleProfileId);
    const order = provided ? directive.parse(provided) : buildTechnicalSelectsDirective(v, brief, live);
    const data: Omit<EditPlan, 'planId'> = {
      version: 1 as const,
      projectId: v.id,
      baseRevision: revision,
      libraryRevision: live.libRev,
      styleRevision: profile?.revision,
      mode: 'selects',
      selectsRevision: live.liveSelRev,
      decisionRevision: live.liveDecRev,
      evidenceRevision: live.evRev,
      sourceRevision: live.srcState.sourceRevision,
      sourceHashes: collectAssetHashesForPlan(v, order, live.liveSelects),
      variant: provided ? 'Agent' : 'Selects',
      brief,
      ...order,
      warnings: provided ? [] : ['本地技术直排（基于当前有效精选与事件，不代替 Agent 审美判断）'],
    };
    const plan: EditPlan = { ...data, planId: shortId('p', data) };
    const compiled = await compile(v, plan, undefined, true);
    return v.lock(async () => {
      const list = variants(v);
      v.put('plans/' + plan.planId, plan);
      const row = {
        planId: plan.planId,
        variant: plan.variant,
        explanation: plan.explanation,
        state: 'draft',
        mode: 'selects' as const,
        chapters: plan.chapters.length,
        durationMs: compiled.durationMs,
        added: compiled.added,
        warnings: compiled.warnings,
      };
      const existing = list.find((x) => x.planId === plan.planId);
      if (!existing) list.unshift(row);
      else if (
        existing.state === 'cancelled' ||
        (existing.state === 'applied' && project(v).revision === plan.baseRevision)
      ) {
        existing.state = 'draft';
        delete existing.revision;
        delete existing.previewId;
      }
      v.put('variants', list);
      v.put('active', plan.planId);
      v.put('request', null);
      return {
        status: 'draft',
        mode: 'selects' as const,
        baseRevision: revision,
        selectsRevision: live.liveSelRev,
        decisionRevision: live.liveDecRev,
        evidenceRevision: live.evRev,
        sourceRevision: live.srcState.sourceRevision,
        plans: [existing ?? row],
      };
    });
  }

  const rows = readShots(v).map((s) =>
    s.status === 'review'
      ? {
          ...s,
          scene: undefined,
          tags: [],
          description: undefined,
          semanticScore: undefined,
          storyScore: undefined,
          location: undefined,
        }
      : s,
  );
  const { revision } = project(v),
    lib = libraryRevision(v),
    profile = getStyle(v, brief.styleProfileId);
  const result: { plan: EditPlan; compiled: Awaited<ReturnType<typeof compile>> }[] = [];
  for (const variant of provided ? ['Agent'] : multiple ? ['A', 'B', 'C'] : ['A']) {
    const order = provided ? directive.parse(provided) : storyOrder(rows, brief, variant);
    if (!provided && brief.genre !== 'talking-head-knowledge' && brief.narrativeMode !== 'talking-head') {
      order.globalStyle = { lookPreset: 'natural_clean', titleStyle: 'caption_clean' };
      order.shots = Object.fromEntries(
        order.chapters
          .flatMap((c) => c.shotIds ?? c.sequence ?? [])
          .flatMap((id, i) =>
            i % 4 ? [] : [[id, { motion: i % 8 ? 'slow_pull' : 'slow_push', intensity: 'subtle' }]],
          ),
      );
      order.snapToBeats = !!brief.musicAssetId;
    }
    const proxyIds = v.get<{ proxyIds?: string[] } | null>('request', null)?.proxyIds ?? [];
    if (
      provided &&
      mode === 'cloud' &&
      order.chapters.some((c) =>
        (c.shotIds ?? c.sequence ?? []).some(
          (id) =>
            !rows.some((s) => s.shotId === id && (s.status === 'confirmed' || proxyIds.includes(s.assetId))),
        ),
      )
    )
      throw Error('云端计划引用未经确认的镜头');
    const data = {
      version: 1 as const,
      projectId: v.id,
      baseRevision: revision,
      libraryRevision: lib,
      styleRevision: profile?.revision,
      variant,
      brief,
      ...order,
      warnings: provided ? [] : ['本地技术初排，未代替 Agent 审美判断'],
    };
    const plan = { ...data, planId: shortId('p', data) };
    const compiled = await compile(v, plan);
    const signature = digest(compiled.decisions.map((d) => [d.shotId, d.startMs, d.endMs, d.atMs, d.role]));
    if (
      !result.some(
        (r) =>
          digest(r.compiled.decisions.map((d) => [d.shotId, d.startMs, d.endMs, d.atMs, d.role])) ===
          signature,
      )
    )
      result.push({ plan, compiled });
    else result[0].compiled.warnings.push('现有素材和约束使部分方案完全一致，已合并');
  }
  return v.lock(async () => {
    const list = variants(v);
    const plans = result.map(({ plan, compiled }) => {
      v.put('plans/' + plan.planId, plan);
      const row = {
        planId: plan.planId,
        variant: plan.variant,
        explanation: plan.explanation,
        state: 'draft',
        chapters: plan.chapters.length,
        durationMs: compiled.durationMs,
        added: compiled.added,
        warnings: compiled.warnings,
      };
      const existing = list.find((x) => x.planId === plan.planId);
      if (!existing) list.unshift(row);
      else if (
        existing.state === 'cancelled' ||
        (existing.state === 'applied' && project(v).revision === plan.baseRevision)
      ) {
        existing.state = 'draft';
        delete existing.revision;
      }
      return existing ?? row;
    });
    v.put('variants', list);
    v.put('active', plans[0].planId);
    v.put('request', null);
    return { status: 'draft', plans };
  });
}
export async function compile(
  v: Vault,
  p: EditPlan,
  selection?: string[],
  allowCancelled = false,
  partialPreview = false,
) {
  const row = variants(v).find((x) => x.planId === p.planId);
  if (row?.state === 'cancelled' && !allowCancelled) throw Error('草稿已取消');
  if (isSelectsDirective(p)) {
    return compileSelectsVariant(v, p, selection, allowCancelled, partialPreview);
  }
  const { doc, revision } = project(v);
  if (revision !== p.baseRevision) throw Error('时间轴已更新，拒绝覆盖人工编辑');
  const style = getStyle(v, p.brief.styleProfileId);
  if (style?.revision !== p.styleRevision || libraryRevision(v) !== p.libraryRevision)
    throw Error('素材、文稿或风格已变化，请重新规划');
  const m = manifest(v),
    rows = readShots(v);
  const music = p.brief.musicAssetId ? assetFor(v, p.brief.musicAssetId) : undefined;
  if (music) assertMusic(music);
  if (music && !music.meta.hasAudio) throw Error('配乐素材不含音轨');
  let rhythm: Awaited<ReturnType<typeof audioRhythm>> | undefined;
  if (music) {
    const key = 'rhythm/' + music.assetId;
    const file = await currentSource(v, music);
    rhythm = v.get<typeof rhythm>(key, undefined);
    if (!rhythm) {
      rhythm = await audioRhythm(file);
      v.put(key, rhythm);
    }
  }
  const selected = new Set(p.chapters.flatMap((c) => c.shotIds ?? c.sequence ?? []));
  for (const a of m.assets) {
    const locked = transcripts(v, a.assetId).filter((line) => line.locked);
    if (!locked.length) continue;
    for (const row of rows.filter((s) => s.assetId === a.assetId && s.kind !== 'audio'))
      if (
        locked.some((line) => line.startMs < row.endMs && line.endMs > row.startMs) &&
        (!selected.has(row.shotId) ||
          (selection?.length &&
            !selection.includes(row.shotId) &&
            !p.chapters.some((c) => selection.includes(c.id) && (c.shotIds ?? c.sequence ?? []).includes(row.shotId))))
      )
        throw Error('不能遗漏已锁定的文稿句段');
  }
  const compiled = compilePlan(doc, p, rows, {
    style: style?.settings,
    selection,
    segments: m.assets.flatMap((a) => transcripts(v, a.assetId)),
    music,
    beats: rhythm?.beats,
  });
  if (compiled.doc.tracks.slice(0, compiled.trackCount).some((t) => t.clips.some((c) => c.filter.lutPath)))
    v.store.ensureBuiltinLuts(v.id);
  const assets = new Map(m.assets.map((a) => [a.sourcePath, a]));
  const checked = new Set<string>();
  for (const t of compiled.doc.tracks.slice(0, compiled.trackCount))
    for (const c of t.clips) {
      if (!c.src) continue;
      const asset = assets.get(c.src);
      if (!asset || c.inPoint < 0 || Math.round(c.outPoint * 1000) > asset.durationMs)
        throw Error('镜头素材缺失或超界');
      if (!checked.has(c.src)) {
        await currentSource(v, asset);
        checked.add(c.src);
      }
    }
  const previewId = shortId('preview', p.planId, selection, serializeFilmHtml(compiled.doc));
  return {
    ...compiled,
    ...diffProjectSummary(doc, compiled.doc, compiled.offsetMs, compiled.durationMs, compiled.added, compiled.trackCount),
    previewId,
    musicGuide: rhythm && { bpm: rhythm.bpm, sections: rhythm.energySections.slice(0, 32) },
  };
}
export async function apply(
  v: Vault,
  planId: string,
  expectedRevision: string,
  previewId: string,
  selection?: string[],
) {
  assertTimelineWritable(v);
  return v.lock(async () => {
    const p = getPlan(v, planId),
      list = variants(v),
      row = list.find((x) => x.planId === p.planId);
    if (!row || row.state === 'cancelled') throw Error('草稿已取消');
    const current = project(v);
    const appliedMarker = v.get<{ planId: string; revision: string } | null>('applied/' + previewId, null);
    if (
      row.state === 'applied' &&
      (appliedMarker ||
        row.previewId === previewId ||
        current.doc.tracks.some((t) => t.id === planId + '-A-Roll' || t.id === planId + '-main'))
    ) {
      if (row.previewId && row.previewId !== previewId && !appliedMarker) {
        throw Error('该方案已应用其他预演版本，拒绝覆盖当前工程');
      }
      return { duplicate: true, revision: current.revision, appliedRevision: row.revision, previewId };
    }
    if (expectedRevision !== p.baseRevision || expectedRevision !== current.revision) throw Error('版本冲突');
    const c = await compile(v, p, selection);
    if (c.previewId !== previewId) throw Error('预演已变化，请重新确认');
    const snap = await v.store.saveProject(v.id, c.doc, {
      expectedRevision,
      source: 'codex',
      action: 'roughcut',
      summary: '应用粗剪 ' + planId,
    });
    v.put('decisions/' + planId, c.decisions);
    v.put('applied/' + previewId, { planId, revision: snap.revision, at: Date.now() });
    row.state = 'applied';
    row.revision = snap.revision;
    row.previewId = previewId;
    v.put('variants', list);
    return {
      revision: snap.revision,
      added: c.added,
      durationMs: c.durationMs,
      duplicate: false,
      previewId,
      baseProjectHash: 'baseProjectHash' in c ? c.baseProjectHash : undefined,
      proposedProjectHash: 'proposedProjectHash' in c ? c.proposedProjectHash : undefined,
      decisions: c.decisions,
    };
  });
}
