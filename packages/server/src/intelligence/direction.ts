import { z } from 'zod';
import { evidenceCapturedRange, listEvidenceLedger } from './evidence.js';
import { currentSource, readShots } from './library.js';
import { getStyleDna } from './styles.js';
import type { Vault } from './vault.js';
import { id } from '@vlogcut/core/intelligence';

// Agent 解释意图和画面。本地只检查引用、约束与节拍分工，不从文件名推断语义。
const forms = ['observe', 'demo', 'compare', 'diagram', 'speech', 'action'] as const;
type Form = typeof forms[number];
const craft: Record<Form, [string, string]> = {
  observe: ['让环境变化、视线或脚步带出下一镜。没有转折就不制造冲突。', '去掉旁白和包装，地点与行动还能接上吗？'],
  demo: ['先交代结果，再保留操作前、触发、反馈。只在控件难辨时放大，随后回全景。', '手机尺寸能看清目标和反馈吗？不要用动画代替操作证据。'],
  compare: ['锁定同一构图与尺度，只换一个变量。差异不明显就延长对照，不靠震动强调。', '关掉标题，观众还能指出变化在哪里吗？'],
  diagram: ['只画实拍无法解释的关系。沿用上一镜物体或时间轴比例，解释完回实景。', '数字有出处吗？删除图形不损失信息就删掉。'],
  speech: ['完整保留决定含义的句子和反应，补画面只覆盖对应信息，不逐字做动效。', '实际听过衔接吗？否定、停顿、人物关系是否被改变？'],
  action: ['以动作起势、接触和结果组织镜头，重复动作按方向衔接，保留结果落点。', '慢放切点，方向是否反转、动作是否重复或跳步？'],
};
const priorities: Record<string, Form[]> = {
  experience: ['observe','action','speech','compare','demo','diagram'],
  reproduce: ['demo','compare','action','speech','diagram','observe'],
  explain: ['compare','diagram','demo','speech','observe','action'],
  follow: ['speech','observe','action','demo','compare','diagram'],
};
const beat = z.object({
  aim: z.enum(['experience','reproduce','explain','follow']),
  observation: z.string().trim().min(1).max(180),
  evidenceIds: z.array(id).min(1).max(8),
  feasible: z.array(z.enum(forms)).min(1).max(6),
  relation: z.string().trim().min(1).max(120).optional(),
}).strict();
export const directionShape = {
  beats: z.array(beat).min(1).max(24),
  avoid: z.array(z.enum(forms)).max(6).default([]),
  styleId: id.optional(),
};
type Input = z.output<z.ZodObject<typeof directionShape>>;

export async function directBeats(v: Vault, input: Input) {
  const excluded = new Set<string>(input.avoid);
  if (input.styleId) {
    const dna = getStyleDna(v, input.styleId).dna;
    for (const rejected of Object.keys(dna.rejectedTechniques)) excluded.add(rejected);
  }
  const ledger = new Map(listEvidenceLedger(v).map(e => [e.evidenceId, e]));
  const shots = new Map(readShots(v).map(s => [s.shotId, s]));
  const checked = new Set<string>();
  let previous: Form | undefined;
  let first = true;
  const plan = [];
  for (const b of input.beats) {
    const visualIds = new Set<string>();
    let audio = false, motion = false;
    const shotIds = new Set<string>();
    for (const key of new Set(b.evidenceIds)) {
      const e = ledger.get(key);
      const s = e?.shotId && shots.get(e.shotId);
      if (!s || !e || s.excluded || e.planId || e.previewId || e.renderHash ||
          (e.projectId && e.projectId !== v.id) || (e.assetId && e.assetId !== s.assetId) ||
          e.sourceHash !== s.sourceHash || e.state !== 'CONFIRMED' || !evidenceCapturedRange(e))
        throw Error('需要当前未排除镜头的已确认源证据：' + key);
      const identity = JSON.stringify([s.sourcePath,s.sourceHash]);
      if (!checked.has(identity)) {
        await currentSource(v, s);
        checked.add(identity);
      }
      shotIds.add(s.shotId);
      if (['full_frame','contact_sheet','roi_frame','motion_clip','frame_sequence'].includes(e.kind)) visualIds.add(e.evidenceId);
      audio ||= e.kind === 'audio_snippet';
      motion ||= e.kind === 'motion_clip' || e.kind === 'frame_sequence';
    }
    const candidates = priorities[b.aim].filter(form =>
      b.feasible.includes(form) && !excluded.has(form) &&
      (form === 'speech' ? audio : visualIds.size > 0) &&
      (form !== 'action' || motion) &&
      (form !== 'diagram' || !!b.relation) &&
      (form !== 'compare' || visualIds.size >= 2));
    const [pick, alternative] = candidates;
    const warning = !pick ? '证据或可用剪法不足，补证或省略，不擅自替换。'
      : previous === pick ? '连续同类段落：如果没有新信息就合并，不为变化强加转场。'
      : first && pick === 'demo' ? '先给观众看得见的结果，不从安装、片头或软件定义开始。' : undefined;
    plan.push({ shotIds: [...shotIds], pick: pick ?? null, alternative, warning,
      treatment: pick && craft[pick][0], check: pick && craft[pick][1] });
    previous = pick;
    first = false;
  }
  return { advisoryOnly: true, plan, avoid: [...excluded], next: '由外部 Agent 对照原片取舍；不证明已看懂、区间覆盖或审片通过。' };
}
