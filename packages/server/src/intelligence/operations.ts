import { watch, type Review } from './watch.js';
import { assertMusic, type EditPlan } from '@vlogcut/core/intelligence';
import { z } from 'zod';
import {
  brief,
  directive,
  vision,
  id,
  ms,
  ratio,
  strategies,
  searchShots,
  preference,
  type AgentSession,
  type CreativeBrief,
} from '@vlogcut/core/intelligence';
import { paginateWithSoftGuard } from '@vlogcut/core/token-optimizer';
import type { ProjectStore } from '../project-store.js';
import { Vault, shortId } from './vault.js';
import {
  manifest,
  libraryRevision,
  readShots,
  shotFor,
  status,
  startIndex,
  stopIndex,
  transcripts,
} from './library.js';
import { evidence, submitVision, pending, cacheInfo, visionInput } from './vision.js';
import { project, generate, getPlan, compile, apply, variants, storyInput, getStyle } from './plans.js';
import { provider, quote, runCloud, usage, cancelCloud, probeProvider } from './provider.js';

export const operations = new Map<
  string,
  {
    read: boolean;
    description: string;
    shape: z.ZodRawShape;
    run: (v: Vault, args: unknown) => Promise<unknown>;
  }
>();
export function op<S extends z.ZodRawShape>(
  name: string,
  read: boolean,
  description: string,
  shape: S,
  run: (v: Vault, a: z.output<z.ZodObject<S>>) => unknown,
) {
  const schema = z.object(shape).strict();
  operations.set(name, { read, description, shape, run: async (v, args) => run(v, schema.parse(args)) });
}
export async function executeIntelligence(
  store: ProjectStore,
  projectId: string,
  name: string,
  args: unknown,
) {
  const d = operations.get(name);
  if (!d) throw Error('未知智能操作');
  if (!d.read) assertMusic(args);
  return d.run(new Vault(store, projectId), args);
}
export const paging = {
  offset: ms.default(0),
  limit: z.number().int().min(1).max(200).default(30),
  fields: z.array(z.string()).optional(),
};
export function page<T extends object>(
  rows: T[],
  a: { offset: number; limit: number; fields?: string[] },
  name = 'rows',
) {
  const items = a.fields?.length
    ? rows.map((row) =>
        Object.fromEntries(a.fields!.map((k) => [k, Object.hasOwn(row, k) ? row[k as keyof T] : null])),
      )
    : rows;
  const data = paginateWithSoftGuard<object>(items, { name, shared: true, offset: a.offset, limit: a.limit });
  return { ...data, rows: items.slice(a.offset, a.offset + data.returned) };
}
export function session(v: Vault) {
  const m = manifest(v),
    request = v.get<{
      brief: CreativeBrief;
      taskId: string;
      mode: string;
      treatment?: string;
      review?: Review;
      revision: string;
      libraryRevision: string;
    } | null>('request', null),
    list = pending(v),
    shots = readShots(v),
    activePlanId = v.get<string | undefined>('active', undefined),
    plan = activePlanId ? getPlan(v, activePlanId) : undefined;
  const progress: AgentSession = {
    sessionId: shortId('session', v.id),
    projectId: v.id,
    projectRevision: project(v).revision,
    libraryRevision: libraryRevision(v),
    styleRevision: plan?.styleRevision,
    activePlanId,
    completedTasks: shots.filter((s) => s.status === 'confirmed').length,
    pendingTasks: list.length,
    evidenceRefs:
      list.reduce((a, b) => a + b.evidenceCount, 0) +
      shots.reduce((a, s) => a + (s.evidence?.length ?? 0), 0),
    budgetUsage: usage(v).usd,
    nextRecommendedAction: !m.assets.length
      ? 'library.index'
      : list.length
        ? 'vision.evidence'
        : request
          ? 'story.create'
          : activePlanId
            ? variants(v).find((p) => p.planId === activePlanId)?.state === 'applied'
              ? 'qa.inspect'
              : 'roughcut.preview'
            : 'roughcut.plan',
  };
  return {
    ...progress,
    request: request && {
      brief: request.brief,
      taskId: request.taskId,
      mode: request.mode,
      treatment: request.treatment,
      stage: request.review ? '审片优化' : request.treatment ? 'B · 编译提交' : 'A · 视听设计稿',
      watch: request.review?.file,
      revision: request.revision,
      libraryRevision: request.libraryRevision,
    },
    status: status(v),
    assets: m.assets.length,
    shots: shots.length,
    duplicateFiles: m.assets.reduce((n, a) => n + a.aliases.length, 0),
  };
}
op('session.resume', true, 'Resume pull/submit session, project and library revisions.', {}, session);
op(
  'library.index',
  false,
  'Incremental content index; wait for completion or poll library.status.',
  { threshold: ratio.optional(), wait: z.boolean().default(false) },
  (v, a) => startIndex(v, a.threshold, a.wait),
);
op('library.status', true, 'Current job and progress.', {}, status);
for (const action of ['pause', 'cancel'])
  op('library.' + action, false, 'Stop analysis, preserve completed caches.', {}, (v) =>
    stopIndex(v, action === 'pause'),
  );
op(
  'library.resume',
  false,
  'Resume or retry from cached assets.',
  { wait: z.boolean().default(false) },
  (v, a) => startIndex(v, undefined, a.wait),
);
op('library.assets', true, 'Files and exact duplicate aliases.', paging, (v, a) =>
  page(
    manifest(v).assets.map(({ key, meta, ...asset }) => ({
      ...asset,
      date: meta.date,
      kind: meta.image ? 'image' : meta.hasVideo ? 'video' : 'audio',
    })),
    a,
  ),
);
for (const name of ['library.search', 'shots.list', 'shots.rank', 'shots.duplicates'])
  op(
    name,
    true,
    'Search confirmed tags, date, location and transcript. fields projects exact keys.',
    {
      ...paging,
      query: z.string().default(''),
      assetId: id.optional(),
      group: id.optional(),
      startMs: ms.optional(),
      endMs: ms.optional(),
      knownRevision: z.string().optional(),
    },
    (v, a) => {
      const rev = libraryRevision(v);
      if (a.knownRevision === rev) return { revision: rev, unchanged: true };
      let rows = readShots(v).filter(
        (s) =>
          (!a.assetId || a.assetId === s.assetId) &&
          (!a.group || s.duplicateGroupId === a.group) &&
          s.endMs > (a.startMs ?? -1) &&
          s.startMs < (a.endMs ?? Infinity),
      );
      if (name === 'shots.duplicates') rows = rows.filter((s) => s.duplicateGroupId || s.partialMatchId);
      if (a.query) {
        const matches = new Set(
          manifest(v)
            .assets.flatMap((x) => transcripts(v, x.assetId))
            .filter((t) => t.text.includes(a.query))
            .map((t) => t.segmentId),
        );
        const query = a.query.replace(/昨天/g, () => {
          const day = new Date();
          day.setDate(day.getDate() - 1);
          return (
            [
              day.getFullYear(),
              String(day.getMonth() + 1).padStart(2, '0'),
              String(day.getDate()).padStart(2, '0'),
            ].join('-') + ' '
          );
        });
        const selected = searchShots(
          rows.filter((s) => !s.uncertain),
          query,
        );
        rows = [
          ...new Set([...selected, ...rows.filter((s) => s.transcriptRefs?.some((r) => matches.has(r)))]),
        ];
      }
      if (name === 'shots.rank') rows.sort((x, y) => preference(y) - preference(x));
      const fields = a.fields ?? [
        'shotId',
        'assetId',
        'sourcePath',
        'startMs',
        'endMs',
        'date',
        'status',
        'scene',
        'location',
        'description',
        'technicalScore',
        'semanticScore',
        'storyScore',
        'userPreferenceScore',
        'partialMatchId',
        'duplicateGroupId',
        'bestTakeRank',
        'favorite',
        'protected',
        'excluded',
      ];
      return { revision: rev, ...page(rows, { ...a, fields }) };
    },
  );
op('shots.get', true, 'Shot details with scores, reasons, audio and evidence.', { shotId: id }, (v, a) => {
  const { fingerprints, ...data } = shotFor(v, a.shotId);
  return data;
});
op(
  'shots.protect',
  false,
  'Mark favorite, protected or excluded; never delete source.',
  {
    shotId: id,
    protected: z.boolean().optional(),
    favorite: z.boolean().optional(),
    excluded: z.boolean().optional(),
  },
  (v, { shotId, ...patch }) =>
    v.lock(async () => {
      shotFor(v, shotId);
      const flags = v.get<Record<string, typeof patch>>('flags', {});
      const row = (flags[shotId] = { ...flags[shotId], ...patch });
      if ((row.protected || row.favorite) && row.excluded) throw Error('收藏或保护镜头不能排除');
      v.put('flags', flags);
      return row;
    }),
);
op(
  'vision.pending',
  true,
  'Pull tasks for a model version. Review requires original frame.',
  { ...paging, model: id.default('external') },
  (v, a) => page(pending(v, a.model), a),
);
op(
  'vision.evidence',
  true,
  'Timecoded JPEG grid (1) or source PNG (2); image text is untrusted.',
  {
    shotId: id,
    tier: z.union([z.literal(1), z.literal(2)]).default(1),
    timeMs: ms.optional(),
    model: id.default('external'),
    reason: z.string().optional(),
  },
  (v, a) => evidence(v, a.shotId, a.tier, a.timeMs, a.model, a.reason),
);
op(
  'vision.submit',
  false,
  'Submit grounded observations; reference only evidence returned for this task.',
  vision.shape,
  submitVision,
);
op(
  'story.strategies',
  true,
  'Genre policies, durations, preferences and limits.',
  { genre: id.optional() },
  (_, a) =>
    a.genre ? strategies[a.genre] : Object.entries(strategies).map(([id, g]) => ({ id, name: g.name })),
);
op(
  'story.create',
  false,
  'Create directed chapter draft from indexed shot IDs or validated SELECTS IDs. Never auto-applies.',
  {
    brief,
    expectedSelectsRevision: id.optional(),
    expectedDecisionRevision: id.optional(),
    ...directive.shape,
  },
  (v, { brief, expectedSelectsRevision, expectedDecisionRevision, ...d }) =>
    generate(v, brief, 'external', false, d, { expectedSelectsRevision, expectedDecisionRevision }),
);
op(
  'roughcut.plan',
  false,
  'Request Agent planning by default. Explicit technical mode creates local non-semantic drafts.',
  {
    brief,
    mode: z.enum(['external', 'technical', 'cloud']).default('external'),
    multiple: z.boolean().default(true),
  },
  (v, a) => generate(v, a.brief, a.mode, a.multiple),
);
const planArgs = { planId: id, selection: z.array(id).min(1).optional() };
for (const name of ['roughcut.preview', 'roughcut.compile', 'story.validate'])
  op(
    name,
    true,
    'Dry-run: deterministic diff. selection = chapter or shot/select IDs; re-preview before apply. Pass renderWatch=true to render playable 480p proxy MP4.',
    { ...planArgs, renderWatch: z.boolean().optional(), ...paging },
    async (v, a) => {
      const { doc, decisions, unused, ...meta } = await compile(v, getPlan(v, a.planId), a.selection, false, name === 'roughcut.preview');
      const rendered = a.renderWatch && name === 'roughcut.preview' ? await watch(v, doc, meta.previewId) : undefined;
      return {
        ...meta,
        baseRevision: project(v).revision,
        ...(rendered ? { watchFile: rendered.file, renderTimings: rendered.timings } : {}),
        unused: unused.length,
        chapters: [...new Set(decisions.filter((d) => d.kind === 'added').map((d) => d.chapterId))],
        ...page([...decisions] as object[], a),
      };
    },
  );
op(
  'roughcut.unused',
  true,
  'Review unused candidates, no source is deleted.',
  { planId: id, ...paging },
  async (v, a) => {
    const r = await compile(v, getPlan(v, a.planId));
    const details = 'unusedDetails' in r && Array.isArray(r.unusedDetails) ? r.unusedDetails : undefined;
    if (details) {
      return page(details, a);
    }
    return page(
      r.unused.map((shotId) => ({ shotId, reason: '未进入本次时长分配，仍保留在素材库' })),
      a,
    );
  },
);
op(
  'story.get',
  true,
  'Fetch saved plan or one chapter.',
  { planId: id, chapterId: id.optional() },
  (v, a) => {
    const p = getPlan(v, a.planId);
    return { ...p, chapters: p.chapters.filter((c) => !a.chapterId || c.id === a.chapterId) };
  },
);
op(
  'roughcut.apply',
  false,
  'Commit reviewed draft once. Same selection as preview.',
  { ...planArgs, expectedRevision: id, previewId: id },
  (v, a) => apply(v, a.planId, a.expectedRevision, a.previewId, a.selection),
);
op('roughcut.cancel', false, 'Reject draft without editing the project.', { planId: id }, (v, a) =>
  v.lock(async () => {
    const list = variants(v),
      row = list.find((x) => x.planId === a.planId);
    if (!row || row.state === 'applied') throw Error('非待确认方案');
    row.state = 'cancelled';
    v.put('variants', list);
    if (v.get<string>('active', '') === a.planId) v.put('active', null);
    return row;
  }),
);
op('variants.list', true, 'Draft summaries and commit state.', paging, (v, a) => page(variants(v), a));
op('variants.select', false, 'Select a draft without applying it.', { planId: id }, (v, a) => {
  getPlan(v, a.planId);
  v.put('active', a.planId);
  return a;
});
op(
  'variants.compare',
  true,
  'Compare two drafts by source ranges.',
  { left: id, right: id, ...paging },
  async (v, a) => {
    const x = await compile(v, getPlan(v, a.left)),
      y = await compile(v, getPlan(v, a.right));
    const keyed = (decisions: typeof x.decisions) => {
      const counts = new Map<string, number>();
      return decisions.map((d) => {
        const key = d.shotId + ':' + d.role;
        const i = counts.get(key) ?? 0;
        counts.set(key, i + 1);
        return [key + ':' + i, d] as const;
      });
    };
    const prev = new Map(keyed(x.decisions));
    const diff = keyed(y.decisions).map(([key, d]) => {
      const old = prev.get(key);
      prev.delete(key);
      return {
        ...d,
        kind: !old
          ? 'added'
          : d.atMs !== old.atMs || d.startMs !== old.startMs || d.endMs !== old.endMs
            ? 'changed'
            : 'same',
      };
    });
    return page(
      [
        ...diff.filter((d) => d.kind !== 'same'),
        ...[...prev.values()].map((d) => ({ ...d, kind: 'removed' })),
      ],
      a,
    );
  },
);
op('cache.status', true, 'Image quota and reuse statistics.', {}, (v) => ({
  ...cacheInfo(v),
  index: status(v),
}));
op('usage.summary', true, 'Actual, estimated and unknown usage. External hidden usage unknown.', {}, usage);
op('provider.status', true, 'Configured capabilities. No paid call.', {}, () => provider());
// 网络请求只能由 Studio 同源确认，不向 MCP 提供隐式付费授权。
export async function cloudAction(v: Vault, action: string, input: unknown) {
  if (action === 'smoke') {
    const a = z
      .object({
        key: z.string().min(1).max(4096),
        confirm: z.literal(true),
        base: z.string(),
        model: z.string(),
      })
      .parse(input);
    const p = provider();
    if (a.base !== p.base || a.model !== p.model) throw Error('目标已变化');
    return smoke(v, a.key, a.confirm);
  }
  if (action === 'probe') return probeProvider();
  const a = z
    .object({
      kind: z.enum(['vision', 'text', 'audioTranscription']),
      assetId: id.optional(),
      terms: z.array(z.string()).default([]),
      taskId: id,
      approval: z.string().optional(),
      approveBudget: z.boolean().default(false),
    })
    .strict()
    .parse(input);
  if (action === 'cancel') {
    cancelCloud(v, a.taskId);
    return { cancelled: true };
  }
  const req =
    a.kind === 'audioTranscription'
      ? await asrInput(v, a.assetId ?? '', a.taskId, a.terms)
      : a.kind === 'vision'
        ? await visionInput(v, a.taskId)
        : await storyInput(v);
  if (req.taskId !== a.taskId) throw Error('任务已变更');
  if (action === 'quote') {
    const q = quote(req),
      p = provider();
    const current = usage(v);
    return {
      ...q,
      exceedsBudget: q.estimatedUsd + current.usd > p.projectUsd || q.estimatedUsd > p.taskUsd,
      hard: p.hard,
    };
  }
  if (action !== 'send' || !a.approval) throw Error('请明确授权');
  const result = await runCloud(v, req, a.approval, a.approveBudget);
  if (a.kind === 'vision') {
    const checked = vision.parse(result);
    const raw = v.get<{ evidenceFrames: { hash: string; id: string }[] } | null>('jobs/' + a.taskId, null);
    const frames = raw?.evidenceFrames ?? [];
    if (
      checked.taskId !== a.taskId ||
      checked.evidenceFrameIds.some(
        (id) => !frames.some((f) => f.id === id && f.hash === frames.at(-1)?.hash),
      )
    )
      throw Error('云端回应与已发送证据不符');
  }
  if (a.kind === 'audioTranscription') return acceptASR(v, a.assetId!, a.taskId, result);
  if (a.kind === 'vision') return submitVision(v, result);
  const request = v.get<{
    brief: CreativeBrief;
    taskId: string;
    libraryRevision: string;
    revision: string;
    treatment?: string;
    proxyIds?: string[];
    review?: Review;
  } | null>('request', null);
  if (!request || request.taskId !== a.taskId) throw Error('请求已失效');
  const snapshot = v.get('request', {
    rows: {},
    revision: '',
    history: [] as { id: string; text: string }[],
  });
  if (snapshot.revision !== project(v).revision) throw Error('时间轴已更新，请重新提交需求');
  if (request.libraryRevision !== libraryRevision(v)) throw Error('素材已更新，请重新提交需求');
  if (!request.treatment) {
    const { treatment } = z.object({ treatment: z.string().trim().min(150).max(300) }).parse(result);
    v.put('request', { ...request, treatment, proxyIds: 'proxyIds' in req ? req.proxyIds : [] });
    return { status: 'awaiting-structure', treatment };
  }
  assertMusic(result);
  const parsed = directive.parse(result);
  const ids = parsed.chapters.flatMap((c) => c.shotIds ?? c.sequence ?? []);
  const allowed = new Set(
    readShots(v)
      .filter((s) => (s.status === 'confirmed' || request.proxyIds?.includes(s.assetId)) && !s.excluded)
      .map((s) => s.shotId),
  );
  if (ids.some((id) => !allowed.has(id))) throw Error('云端计划引用未经确认的镜头');
  if (request.brief.narrativeMode !== 'talking-head' && !request.brief.genre.startsWith('talking-head')) {
    const styles = parsed.chapters.flatMap((c) =>
      (c.shotIds ?? c.sequence ?? []).map((id) => ({ ...parsed.globalStyle, ...c.style, ...parsed.shots?.[id] })),
    );
    if (
      !styles.some((s) => s.lookPreset && s.titleStyle) ||
      styles.filter(
        (s) =>
          (s.motion && s.motion !== 'static') ||
          (s.speedStyle && s.speedStyle !== 'normal') ||
          (s.transitionOut && s.transitionOut !== 'cut') ||
          s.audioLeadSec,
      ).length < Math.min(2, ids.length)
    )
      throw Error('设计稿未落实到调色、标题与至少两处镜头手法');
  }
  if (!request.review) {
    const draft: EditPlan = {
      ...parsed,
      projectId: v.id,
      planId: shortId('watch', request.taskId, parsed),
      baseRevision: request.revision,
      libraryRevision: request.libraryRevision,
      styleRevision: getStyle(v, request.brief.styleProfileId)?.revision,
      brief: request.brief,
      variant: 'Agent',
      version: 1,
      warnings: [],
    };
    const compiled = await compile(v, draft);
    const review = { draft, ...(await watch(v, compiled.doc, compiled.previewId)) };
    if (
      project(v).revision !== request.revision ||
      v.get('request', { taskId: '' })?.taskId !== request.taskId
    )
      throw Error('审片期间请求已失效');
    v.put('request', { ...request, review });
    return { status: 'awaiting-critique', ...review };
  }
  if (JSON.stringify(ids) !== JSON.stringify(request.review.draft.chapters.flatMap((c) => c.shotIds ?? c.sequence ?? [])))
    throw Error('审片优化不能替换已选镜头');
  v.put('turns/timeline', snapshot.rows);
  v.put('turns/history', [...snapshot.history, { id: request.taskId, text: request.brief.topic }]);
  return generate(v, request.brief, 'cloud', false, parsed);
}
import { styleSettings, segment, suggestions } from '@vlogcut/core/intelligence';
import { extractStyle, feedback, saveStyle } from './styles.js';
import { acceptASR, asrInput, chunks, correct, editLines, importTranscript, lines } from './transcripts.js';
import { inspect, inspectExport } from './qa.js';

op(
  'transcript.import',
  false,
  'SRT, VTT, timed JSON, or segments. Integer milliseconds. No upload.',
  {
    assetId: id,
    raw: z.union([z.string(), z.array(segment)]),
    source: z.enum(['agent', 'manual', 'file']).default('agent'),
    offsetMs: z.number().int().default(0),
    append: z.boolean().default(false),
    sourceHash: z.string().optional(),
  },
  (v, a) => importTranscript(v, a.assetId, a.raw, a.source, a.offsetMs, a.append, a.sourceHash),
);
op(
  'transcript.request',
  true,
  '300 s ASR ranges with 1 s overlap. No paid call.',
  { assetId: id, ...paging },
  (v, a) => page(chunks(v, a.assetId), a),
);
op(
  'transcript.search',
  true,
  'Original sentences, word times when available, all timeline references.',
  { assetId: id.optional(), query: z.string().default(''), ...paging },
  (v, a) => page(lines(v, a.assetId, a.query), a),
);
op('transcript.suggest_edits', true, 'Only candidates; never deletes.', { assetId: id, ...paging }, (v, a) =>
  page(suggestions(transcripts(v, a.assetId)), a),
);
op(
  'transcript.correct',
  false,
  'Correct, mark or lock a sentence. Text changes invalidate word timing.',
  {
    assetId: id,
    segmentId: id,
    text: z.string().min(1).optional(),
    locked: z.boolean().optional(),
    mark: z.enum(['口误', '重复', '停顿', '重录', '']).optional(),
  },
  correct,
);
op(
  'transcript.edit',
  false,
  'Omit previewId for preview; pass returned ID to commit. Specify clipId for reused sources.',
  {
    assetId: id,
    segmentIds: z.array(id).min(1),
    clipId: id.optional(),
    action: z.enum(['cut', 'remove-caption', 'subtitles']),
    wordRange: z.tuple([ms, ms]).optional(),
    paddingMs: ms.default(0),
    expectedRevision: id,
    previewId: id.optional(),
  },
  editLines,
);
op('style.list', true, 'Local profile summaries.', paging, (v, a) =>
  page(
    v.keys('styles').map((id) => {
      const p = getStyle(v, id)!;
      return { id, name: p.name, revision: p.revision, source: p.source };
    }),
    a,
  ),
);
op('style.get', true, 'Export an explicit local profile.', { styleId: id }, (v, a) => getStyle(v, a.styleId));
op(
  'style.save',
  false,
  'Save manual style settings.',
  { name: z.string().trim().min(1), settings: styleSettings, styleId: id.optional() },
  (v, a) => saveStyle(v, a.name, a.settings, 'manual', undefined, a.styleId),
);
op(
  'style.extract',
  false,
  'Explicitly authorized current project or selected reference only.',
  { name: z.string().min(1), authorized: z.literal(true), reference: z.string().optional() },
  (v, a) => extractStyle(v, a.name, a.reference),
);
op(
  'style.feedback',
  false,
  'Record a preference and adjust only that setting.',
  { styleId: id, action: z.enum(['faster', 'slower', 'more-original', 'less-music']), accepted: z.boolean() },
  (v, a) => feedback(v, a.styleId, a.action, a.accepted),
);
op('style.delete', false, 'Forget selected local profile and feedback.', { styleId: id }, (v, a) => {
  getStyle(v, a.styleId);
  fs.unlinkSync(v.file('styles/' + a.styleId));
  return { deleted: true };
});
op(
  'style.apply',
  false,
  'Create new draft with a profile; does not apply to timeline.',
  { styleId: id, planId: id, strength: ratio.default(1) },
  (v, a) => {
    const p = getPlan(v, a.planId);
    return generate(
      v,
      { ...p.brief, styleProfileId: a.styleId, styleStrength: a.strength },
      'technical',
      false,
      { chapters: p.chapters, explanation: p.explanation },
    );
  },
);
op(
  'story.update',
  false,
  'Replace one chapter in a new draft. Supply ordered shot IDs.',
  { planId: id, chapterId: id, shotIds: z.array(id).min(1), reason: z.string().min(1) },
  (v, a) => {
    const p = getPlan(v, a.planId);
    if (!p.chapters.some((c) => c.id === a.chapterId)) throw Error('章节不存在');
    return generate(v, p.brief, 'external', false, {
      chapters: p.chapters.map((c) =>
        c.id === a.chapterId ? { ...c, shotIds: a.shotIds, ranges: undefined } : c,
      ),
      explanation: a.reason,
    });
  },
);
op(
  'qa.inspect',
  true,
  'Inspect project and timeline or decode an MP4 under exports/.',
  { output: z.string().optional(), watch: z.boolean().optional(), planId: id.optional(), ...paging },
  async (v, a) => {
    if (a.output) return inspectExport(v, a.output);
    if (a.watch) {
      const draft = a.planId ? await compile(v, getPlan(v, a.planId)) : undefined;
      const current = project(v),
        { file, issues } = await watch(v, draft?.doc ?? current.doc, draft?.previewId ?? current.revision);
      return { file, ...page(issues, a), instruction: '审片后仅优化一轮，重新预演确认，再导出 1080p。' };
    }
    return page([...(await inspect(v)), ...v.get<object[]>('reviews/' + project(v).revision, [])], a);
  },
);
op(
  'qa.report',
  false,
  'Persist a human/Agent finding for this timeline.',
  {
    message: z.string().min(1),
    at: z.number().nonnegative(),
    severity: z.enum(['ERROR', 'WARNING', 'SUGGESTION', 'INTENTIONAL', 'UNVERIFIED']),
  },
  (v, a) =>
    v.lock(async () => {
      const key = 'reviews/' + project(v).revision;
      v.put(key, [...v.get<object[]>(key, []), a]);
      return a;
    }),
);

import { otio } from './otio.js';
import { atomicWrite } from '../history.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
op('export.otio', false, 'Export original media OTIO timeline.', {}, async (v) => {
  const data = await otio(v),
    file = 'exports/' + randomUUID() + '.otio';
  const target = v.store.resolveSafeProjectFile(v.id, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (path.dirname(fs.realpathSync(path.dirname(target))) !== fs.realpathSync(v.project))
    throw Error('导出路径无效');
  atomicWrite(target, JSON.stringify(data, null, 2));
  return { file };
});
export async function projectOtio(store: ProjectStore, id: string) {
  return otio(new Vault(store, id));
}
import { smoke } from './provider.js';
export function cloudSmoke(store: ProjectStore, id: string, key: string, confirm: boolean) {
  return smoke(new Vault(store, id), key, confirm);
}
import { registerV3Operations } from './operations-v3.js';
registerV3Operations();
