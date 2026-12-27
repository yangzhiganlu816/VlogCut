import { assertMusic, shotPlan } from '@vlogcut/core/intelligence';
import { operations } from '@vlogcut/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  BudgetGuard,
  BudgetExceededError,
  encodeCompactList,
  paginateWithSoftGuard,
} from '@vlogcut/core/token-optimizer';

interface Definition {
  description: string;
  shape: z.ZodRawShape;
  run: (args: Record<string, unknown>) => Promise<CallToolResult>;
}
const core = new Set([
  'list_projects',
  'create_project',
  'list_media',
  'import_media',
  'get_timeline',
  'batch_edit',
  'render_video',
  'capture_frame',
  'perceive',
]);
const readOnly = new Set([
  'list_projects',
  'list_media',
  'get_timeline',
  'capture_frame',
  'perceive',
  'get_annotations',
  'probe_media',
  'detect_silences',
  'detect_beats',
  'list_sfx',
  'list_shotcards',
  'get_gpu_info',
  'list_vlog_profiles',
  'budget',
]);
const mixed = new Map<string, [string, unknown]>([
  ['manage_shotbook', ['action', 'get']],
  ['record_qa_review', ['action', 'list']],
  ['manage_proxies', ['action', 'status']],
  ['manage_luts', ['action', 'list']],
  ['plan_vlog_blueprint', ['saveToProject', false]],
]);
const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});
export const pageFields = {
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(200).default(30),
};
const envNumber = (key: string) => (process.env[key] ? Number(process.env[key]) : undefined);

export class ToolCatalog {
  private readonly definitions = new Map<string, Definition>();
  private readonly budget = new BudgetGuard({
    tier: z
      .enum(['economy', 'standard', 'premium'])
      .default('standard')
      .parse(process.env.VLOGCUT_MODEL_TIER),
    rates: Object.fromEntries(
      Object.entries({
        textPerMillion: envNumber('VLOGCUT_TEXT_USD_PER_MILLION'),
        visionPerMillion: envNumber('VLOGCUT_VISION_USD_PER_MILLION'),
        base: envNumber('VLOGCUT_VISION_BASE_TOKENS'),
        tile: envNumber('VLOGCUT_VISION_TILE_TOKENS'),
      }).filter(([, value]) => value !== undefined),
    ),
    maxTokens: envNumber('VLOGCUT_MAX_TOKENS'),
    maxUsd: envNumber('VLOGCUT_MAX_USD'),
    hardLimit: process.env.VLOGCUT_HARD_LIMIT === '1',
  });
  tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    handler: (args: z.output<z.ZodObject<S>>) => Promise<CallToolResult>,
  ) {
    const schema = z.object(shape).strict();
    this.definitions.set(name.replace(/^vlog_/, ''), {
      description,
      shape,
      run: (args) => handler(schema.parse(args)),
    });
  }
  private async measured(write: boolean, run: () => Promise<CallToolResult>, args: unknown) {
    this.budget.recordText(JSON.stringify(args));
    const result = await run();
    const text = result.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
    const imageBlocks = result.content.filter((c) => c.type === 'image');
    let images: { width: number; height: number }[] = [];
    if (imageBlocks.length) {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (Number.isSafeInteger(parsed.width) && Number.isSafeInteger(parsed.height)) {
        images = imageBlocks.map(() => ({ width: parsed.width as number, height: parsed.height as number }));
      } else if (Array.isArray(parsed.items)) {
        images = (parsed.items as Array<Record<string, unknown>>)
          .filter((x) => Number.isSafeInteger(x.width) && Number.isSafeInteger(x.height))
          .map((x) => ({ width: x.width as number, height: x.height as number }));
      }
      if (!images.length) {
        images = imageBlocks.map(() => ({ width: 854, height: 480 }));
      }
    }
    try {
      const bill = this.budget.record(text, images);
      if (bill.warning) {
        result._meta = { ...result._meta, budgetWarning: bill };
        result.content.push({
          type: 'text',
          text: `预算提醒：${bill.totalTokens} tokens，估算 ${bill.estimatedUsd.toFixed(6)} USD；未降低画质。`,
        });
      }
    } catch (e) {
      // 写入已提交时不能以失败回应诱发重复提交，保留回执并冻结后续调用。
      if (!(e instanceof BudgetExceededError) || !write || result.isError) throw e;
      this.budget.recordReceipt(text);
      result._meta = { ...result._meta, budgetWarning: e.estimate };
      result.content.push({ type: 'text', text: '写入已完成，不要重试。预算已达上限，后续调用需用户放行。' });
    }
    return result;
  }
  expose(server: McpServer) {
    this.tool(
      'budget',
      'Session text, estimated visual tokens and USD; excludes host prompts.',
      {},
      async () => json(this.budget.snapshot()),
    );
    const read: string[] = [],
      write: string[] = [];
    for (const [op, d] of this.definitions) {
      if (core.has(op)) {
        const isRead = readOnly.has(op);
        server.registerTool(
          `vlog_${op}`,
          { description: d.description, inputSchema: d.shape, annotations: { readOnlyHint: isRead } },
          async (args) => this.measured(!isRead, () => d.run(args), args),
        );
      } else if (!operations.has(op)) {
        if (readOnly.has(op) || mixed.has(op)) read.push(op);
        if (!readOnly.has(op)) write.push(op);
      }
    }
    const catalog = [...this.definitions.keys()]
      .filter((op) => !core.has(op) && !operations.has(op))
      .map((op) => ({ op, via: mixed.has(op) ? 'read/write' : readOnly.has(op) ? 'read' : 'write' }));
    const describe = (op: string) => {
      const key = op.replace(/^vlog_/, '');
      const d = this.definitions.get(key);
      if (!d) throw new Error(`Unknown op: ${key}`);
      const split = mixed.get(key);
      return {
        op: key,
        via: operations.has(key)
          ? operations.get(key)!.read
            ? 'read'
            : 'write'
          : core.has(key)
            ? `vlog_${key}`
            : catalog.find((row) => row.op === key)?.via,
        readWhen: split && { [split[0]]: split[1] },
        description: d.description,
        args: zodToJsonSchema(z.object(d.shape).strict(), { $refStrategy: 'none' }),
      };
    };
    const labels: Record<string, string> = {
      get: '详情',
      list: '列表',
      status: '状态',
      search: '搜索',
      create: '创建',
      delete: '删除',
      apply: '应用',
      save: '保存',
      edit: '编辑',
      cancel: '取消',
      resume: '继续',
      pause: '暂停',
      submit: '提交',
      validate: '校验',
      preview: '预演',
      rank: '排名',
      index: '索引',
      otio: '导出',
      suggest_edits: '建议',
      summary: '汇总',
      duplicates: '查重',
      protect: '保护',
      evidence: '证据',
      request: '请求',
      strategies: '策略',
      extract: '提取',
      correct: '校正',
      import: '导入',
      compare: '比较',
      feedback: '反馈',
      plan: '规划',
      unused: '未用',
      pending: '待办',
      select: '选择',
      update: '更新',
      inspect: '检查',
      report: '报告',
      compile: '编译',
      start: '启动',
      next: '下一步',
      finish: '结束',
      batch: '批量',
      cut: '切点',
      motion: '动态',
      observe: '按能力看片',
      ack: '确认',
      ledger: '台账',
      moments: '时刻',
      action_triplet: '动作段',
      related: '关联',
      neighbors: '邻镜',
      suggest: '推荐',
      range: '区间',
      replace_range: '换段',
      replace_shot: '换镜',
      reorder: '重排',
      insert_broll: '插画',
      remove_range: '删段',
      retime: '变速',
      audio_only: '调音',
      grade_only: '调色',
      rewrite_chapter: '改章',
      restore_range: '恢复',
      prepare: '备审',
      watch: '试看',
      contact_sheet: '总览图',
      inspect_cut: '查切点',
      inspect_frame: '查帧',
      inspect_audio: '查音',
      revise: '返工',
      structure: '结构',
      dna: '风格DNA',
      learn_toggle: '学习开关',
      reject_technique: '拒手法',
      extract_authorized: '授权提风',
      recommend: '荐知识',
      concepts: '方案对比',
      direction: '剪法比较',
      analyze: '专业分析',
      design: '声音设计',
      aesthetic: '审美审片',
      rubric: '评分计算',
      manage: '偏好管理',
      create_editable: '可编场景',
      update_overrides: '改写覆盖',
      preview_frame: '单帧预览',
    };
    const names: Record<string, string> = {
      get_annotations: '审片查看',
      resolve_annotation: '审片处理',
      probe_media: '素材探测',
      manage_track: '剪辑轨道',
      add_clip: '剪辑添加',
      update_clip: '剪辑更新',
      split_clip: '剪辑分割',
      delete_clip: '剪辑删除',
      detect_silences: '声音静音',
      auto_jumpcut: '声音去气口',
      add_subtitles: '剪辑字幕',
      create_scene_card: '画面场景',
      apply_color_preset: '画面调色',
      undo: '剪辑撤销',
      redo: '剪辑重做',
      set_ai_cursor: '审片光标',
      seek_playhead: '剪辑定位',
      add_marker: '审片标记',
      delete_marker: '审片删标',
      set_inout_range: '剪辑区间',
      close_gaps: '剪辑闭隙',
      duplicate_clip: '剪辑复制',
      detach_audio: '声音分离',
      freeze_frame: '画面定格',
      copy_paste_grade: '画面复制色彩',
      reframe_project: '画面改幅',
      set_audio_eq: '声音均衡',
      detect_beats: '声音节拍',
      cut_to_beat: '声音卡点',
      list_sfx: '声音音效',
      add_sfx: '声音加音效',
      list_shotcards: '画面镜头卡',
      apply_shotcard: '画面套卡',
      apply_pip_layout: '画面画中画',
      generate_collage_broll: '画面拼贴',
      manage_shotbook: '画面镜头本',
      record_qa_review: '审片记录',
      get_gpu_info: '系统显卡',
      list_vlog_profiles: '规划题材',
      apply_vlog_profile: '规划套用',
      plan_vlog_blueprint: '规划蓝图',
      set_keyframe: '剪辑关键帧',
      manage_proxies: '素材代理',
      manage_luts: '画面色表',
      budget: '系统预算',
    };
    const legacy = catalog
      .map(({ op }) => ({ op, summary: names[op] ?? '其他' }))
      .sort((a, b) => a.summary.localeCompare(b.summary, 'zh-CN'));
    const smart = [...operations.keys()]
      .sort()
      .map((op) => ({ op, summary: labels[op.split('.')[1]] ?? '查看' }));
    const SMART_PAGE_SIZE = 34;
    const smartPage = (p: number) => smart.slice(p * SMART_PAGE_SIZE, (p + 1) * SMART_PAGE_SIZE);
    const prioritySmart = smart.filter(
      (row) =>
        /^(director\.|evidence\.|inspect\.|selects\.|decisions\.|events\.|preferences\.|review\.|edit\.|shots\.|sequence\.|cuts\.|audio\.|knowledge\.|storyboard\.|scene\.|craft\.|story\.|roughcut\.|vision\.|library\.|session\.|qa\.|export\.)/.test(
          row.op,
        ),
    ).slice(0, 34);
    server.registerTool(
      'vlog_discover_tools',
      {
        description:
          'TOON index. all or page 0 legacy, 1-4 AI. Request schemas by operationNames or op. Pass args to read/write.',
        inputSchema: {
          op: z.string().optional(),
          operationNames: z.array(z.string().min(1)).min(1).max(5).optional(),
          page: z.number().int().min(0).max(4).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      async (input) =>
        this.measured(
          false,
          async () => {
            if (input.operationNames) return json(input.operationNames.map(describe));
            if (input.op) return json(describe(input.op));
            if (input.page && input.page >= 1) {
              const rows = smartPage(input.page - 1);
              return json({
                format: 'toon',
                payload: encodeCompactList('operations', rows),
                ...(input.page * SMART_PAGE_SIZE < smart.length ? { nextPage: input.page + 1 } : {}),
              });
            }
            return json({
              format: 'toon',
              payload: encodeCompactList('operations', legacy),
              ...(input.page === undefined
                ? {
                    intelligence: encodeCompactList('ai', prioritySmart),
                    aiTotal: smart.length,
                    aiNextPage: 1,
                  }
                : { nextPage: 1 }),
            });
          },
          input,
        ),
    );
    for (const [name, ops, isRead] of [
      ['vlog_read', read, true],
      ['vlog_write', write, false],
    ] as const) {
      server.registerTool(
        name,
        {
          description: isRead
            ? 'vlog_look: audit; args {projectId,watch:true,planId?} → 480p'
            : 'story.create: args {projectId,brief,chapters,explanation,globalStyle,shots:{id:style},snapToBeats}. 非口播按节奏组合手法。禁合成配乐。',
          inputSchema: {
            op: z.string().min(1).describe('Exact op from vlog_discover_tools'),
            args: isRead
              ? z.record(z.unknown()).default({})
              : z
                  .object({
                    globalStyle: shotPlan.passthrough().optional(),
                    shots: z.record(z.unknown()).optional(),
                    snapToBeats: z.boolean().optional(),
                  })
                  .passthrough()
                  .default({}),
            ...(isRead ? pageFields : {}),
          },
          annotations: { readOnlyHint: isRead },
        },
        async (input) => {
          const { args } = input;
          const op = isRead && input.op === 'vlog_look' ? 'qa.inspect' : input.op;
          if (!isRead) assertMusic(args);
          const d = this.definitions.get(op);
          if (!d || (!ops.includes(op) && operations.get(op)?.read !== isRead))
            throw Error('Unknown op or wrong read/write channel');
          if (operations.has(op)) {
            if (isRead && 'limit' in d.shape && 'offset' in d.shape) {
              args.limit ??= input.limit;
              args.offset ??= input.offset;
            }
            return this.measured(!isRead, () => d.run(args), input);
          }
          if (op === 'budget') return d.run(args);
          const split = mixed.get(op);
          if (split) {
            const [field, value] = split;
            if (isRead && args[field] === undefined) args[field] = value;
            const parsed = z.object(d.shape).strict().parse(args);
            if ((parsed[field] === value) !== isRead)
              throw new Error(`Use ${isRead ? 'vlog_write' : 'vlog_read'} for this action`);
          }
          return this.measured(
            !isRead,
            async () => {
              const result = await d.run(args);
              if (!isRead || result.isError || result.content[0]?.type !== 'text') return result;
              const data = JSON.parse(result.content[0].text);
              if (Array.isArray(data)) return json(paginateWithSoftGuard(data, input));
              for (const [key, rows] of Object.entries(data)) {
                if (Array.isArray(rows) && rows.every((v) => v && typeof v === 'object'))
                  data[key] = paginateWithSoftGuard(rows, { ...input, name: key });
              }
              return json(data);
            },
            input,
          );
        },
      );
    }
  }
}
