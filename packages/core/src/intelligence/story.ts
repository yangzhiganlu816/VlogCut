import type { CreativeBrief, Directive, ShotRecord, StyleSettings } from './contracts.js';
import { description, preference } from './search.js';
// 独立的策划先验。未确认的动作、表情、地点不用于判断。
function strategy(
  name: string,
  story: string,
  seconds: number[],
  scales: string,
  broll: string,
  order: string,
  voice: string,
  natural: number,
  music: number,
  cleanup: number,
  captions: number,
  transition: number,
  grade: string,
  technical: number,
  avoid: string,
) {
  return {
    name,
    story: story.split('/'),
    seconds,
    scales: scales.split('/'),
    broll: broll.split('/'),
    order,
    voice,
    natural,
    music,
    cleanup,
    captions,
    transition,
    grade,
    technical,
    avoid,
  };
}
export const strategies: Record<string, ReturnType<typeof strategy>> = {
  'daily-lifestyle': strategy(
    '日常生活',
    '日常建立/事情经过/生活余韵',
    [3, 5, 2, 6],
    '中景/特写',
    '街道/手部/日常',
    '时间',
    '保留对话',
    0.8,
    0.24,
    0.25,
    0.5,
    0.08,
    '自然',
    0.5,
    '不强制开场钩子',
  ),
  'travel-documentary': strategy(
    '旅行纪录',
    '出发/抵达/体验/回望',
    [6, 4, 8, 3, 7],
    '全景/中景/特写',
    '交通/地点/街景',
    '时间',
    '保留现场对白',
    0.9,
    0.2,
    0.15,
    0.6,
    0.05,
    '写实',
    0.36,
    '不可混淆行程',
  ),
  'travel-cinematic': strategy(
    '电影感旅行',
    '空间/运动/情绪/远景',
    [5, 2, 4, 7, 3],
    '远景/特写/全景',
    '光影/海岸/运动',
    '景别',
    '留关键对白',
    0.58,
    0.48,
    0.3,
    0.18,
    0.14,
    '电影',
    0.62,
    '不倒置事件因果',
  ),
  'food-explore': strategy(
    '美食探店',
    '店面/选餐/品尝/反应',
    [3, 2, 4, 6],
    '特写/近景/中景',
    '店面/菜品/反应',
    '事件',
    '保留评价',
    0.75,
    0.24,
    0.35,
    0.7,
    0.08,
    '暖色',
    0.55,
    '不伪造评价',
  ),
  'food-cooking': strategy(
    '美食制作',
    '备料/制作/装盘/试吃',
    [4, 3, 2, 5],
    '特写/俯拍',
    '切菜/油煎/装盘',
    '时间',
    '保留步骤',
    0.95,
    0.12,
    0.2,
    0.65,
    0.03,
    '清透',
    0.42,
    '不打乱工序',
  ),
  'study-desk-cozy': strategy(
    '学习陪伴',
    '准备/专注/短歇/收尾',
    [18, 55, 90, 36],
    '中景/固定/特写',
    '书页/键盘',
    '时间',
    '留停顿',
    1,
    0.06,
    0,
    0.1,
    0.01,
    '柔和',
    0.18,
    '静止不是废片',
  ),
  'talking-head-knowledge': strategy(
    '口播知识',
    '问题/论证/例证/结论',
    [7, 12, 8, 15],
    '中景/近景',
    '证据/图表/示例',
    '文稿',
    '保持句意',
    1,
    0.1,
    0.6,
    1,
    0.02,
    '中性',
    0.25,
    '不得删除否定词',
  ),
  'tech-review': strategy(
    '科技评测',
    '问题/测试/细节/对照',
    [5, 3, 8, 4],
    '近景/特写',
    '屏幕/参数/实测',
    '证据',
    '保留条件',
    0.86,
    0.15,
    0.4,
    0.85,
    0.03,
    '中性',
    0.65,
    '不遮盖关键数据',
  ),
  'tech-dev-vlog': strategy(
    '程序员开发',
    '需求/开发/排错/验证',
    [6, 10, 4, 8],
    '中景/近景',
    '代码/键盘/演示',
    '时间',
    '保留讲解',
    0.8,
    0.16,
    0.32,
    0.72,
    0.04,
    '冷调',
    0.45,
    '不裁掉报错上下文',
  ),
  'sports-outdoor': strategy(
    '运动户外',
    '环境/起势/动作/恢复',
    [3, 1.5, 4, 2.5],
    '全景/跟拍',
    '动作/路线/反应',
    '动作',
    '保留口令',
    0.85,
    0.4,
    0.12,
    0.22,
    0.06,
    '明快',
    0.22,
    '不因运动强烈丢弃',
  ),
  unboxing: strategy(
    '开箱购物',
    '外观/开封/上手/结论',
    [4, 2, 5, 3],
    '近景/特写',
    '包装/配件/操作',
    '事件',
    '保留初体验',
    0.82,
    0.18,
    0.28,
    0.52,
    0.05,
    '清晰',
    0.6,
    '不提前呈现未拆物品',
  ),
  'immersive-asmr': strategy(
    '沉浸式 ASMR',
    '入静/触感/环境/留白',
    [15, 24, 42, 19],
    '特写/固定',
    '细节/触感/环境',
    '时间',
    '保持原声',
    1,
    0,
    0,
    0,
    0,
    '自然',
    0.15,
    '禁自动配乐音效和降噪',
  ),
  'xhs-film-aesthetic': strategy(
    '胶片情绪',
    '意象/片刻/余韵',
    [4, 2, 6, 3],
    '特写/远景',
    '光影/花草/窗户',
    '情绪',
    '保留独白',
    0.65,
    0.35,
    0.16,
    0.25,
    0.1,
    '胶片',
    0.48,
    '不用固定口号',
  ),
};
export function resolveBrief(b: CreativeBrief, style: StyleSettings = {}) {
  const g = strategies[b.genre];
  if (!Object.hasOwn(strategies, b.genre) || !g) throw Error('未知题材策略');
  const strength = b.styleStrength;
  const blend = (explicit: number | undefined, learned: number | undefined, base: number) =>
    explicit ?? base * (1 - strength) + (learned ?? base) * strength;
  return {
    ...b,
    rhythm: blend(b.rhythm, style.rhythm, 0.5),
    naturalSoundRatio: blend(b.naturalSoundRatio, style.naturalSoundRatio, g.natural),
    musicIntensity: b.genre === 'immersive-asmr' ? 0 : blend(b.musicIntensity, style.musicIntensity, g.music),
    subtitleDensity: blend(b.subtitleDensity, style.subtitleDensity, g.captions),
    transitionDensity: b.transitionDensity ?? g.transition,
    medianSec: style.medianSec,
    genreRules: g,
  };
}
export function storyOrder(rows: ShotRecord[], b: CreativeBrief, variant: string): Directive {
  const g = resolveBrief(b).genreRules;
  const required = new Set([
    ...b.lockedShotIds,
    ...b.mustInclude.filter((k) => rows.some((s) => s.shotId === k)),
    ...rows.filter((s) => s.kind !== 'audio' && (s.favorite || s.protected)).map((s) => s.shotId),
  ]);
  const candidates = rows.filter(
    (s) =>
      s.kind !== 'audio' &&
      !s.excluded &&
      s.durationMs >= 100 &&
      !b.mustAvoid.some((k) => s.shotId === k || description(s).includes(k.toLowerCase())),
  );
  for (const k of b.mustInclude) {
    const match = candidates.find((s) => s.shotId === k || description(s).includes(k.toLowerCase()));
    if (!match) throw Error('缺少必选内容：' + k);
    required.add(match.shotId);
  }
  const list = candidates.filter(
    (s) => required.has(s.shotId) || !b.deduplicate || !s.bestTakeRank || s.bestTakeRank === 1,
  );
  for (const id of required)
    if (!list.some((s) => s.shotId === id)) throw Error('保护镜头与排除条件冲突或缺少素材：' + id);
  const chrono = (a: ShotRecord, c: ShotRecord) =>
    a.captureTime.localeCompare(c.captureTime) ||
    a.sourcePath.localeCompare(c.sourcePath) ||
    a.startMs - c.startMs;
  const score = (s: ShotRecord) =>
    g.technical * s.technicalScore +
    (1 - g.technical) * preference(s) +
    (s.storyScore ?? 0) * b.storyStrength +
    Number(g.scales.includes(s.shotScale ?? '')) * 0.15 +
    Number(g.broll.some((k) => description(s).includes(k))) * 0.1;
  list.sort(chrono);
  const ordered = ['food-cooking', 'talking-head-knowledge', 'study-desk-cozy', 'travel-documentary'].includes(
    b.genre,
  );
  if (!ordered) {
    if (variant === 'B' || b.narrativeMode === 'cinematic' || b.narrativeMode === 'emotional')
      list.sort((a, c) => score(c) - score(a) || chrono(a, c));
    if (variant === 'C' || b.narrativeMode === 'montage')
      list.sort(
        (a, c) =>
          Number(c.recommendedUsage?.includes('开场') ?? false) -
            Number(a.recommendedUsage?.includes('开场') ?? false) ||
          (c.quality?.motion ?? 0) - (a.quality?.motion ?? 0) ||
          chrono(a, c),
      );
    if (variant !== 'A')
      for (let i = 1; i < list.length - 1; i++) {
        const prev = list[i - 1];
        if (prev.assetId === list[i].assetId || (prev.shotScale && prev.shotScale === list[i].shotScale)) {
          const j = list.findIndex(
            (s, k) =>
              k > i && s.assetId !== prev.assetId && (!prev.shotScale || prev.shotScale !== s.shotScale),
          );
          if (j > 0) [list[i], list[j]] = [list[j], list[i]];
        }
      }
  }
  const target = b.targetDurationSec,
    spacing = target <= 60 ? 18 : target <= 180 ? 42 : target <= 600 ? 85 : target <= 1800 ? 155 : 230;
  const count = Math.min(list.length, Math.ceil(target / spacing));
  const chapters: Directive['chapters'] = [];
  for (let i = 0; i < count; i++) {
    const part = list.slice(Math.floor((i * list.length) / count), Math.floor(((i + 1) * list.length) / count));
    const scene = part[0].scene ?? g.story[Math.floor((i * g.story.length) / count)];
    chapters.push({ id: 'ch' + (i + 1), name: scene, shotIds: part.map((s) => s.shotId) });
  }
  if (!chapters.length) throw Error('无可用镜头，请检查索引及排除条件');
  return {
    chapters,
    explanation: `${g.name} · ${variant === 'A' ? '时间与事件' : variant === 'B' ? '构图与留白' : '紧凑动作'} · ${g.voice}；${g.avoid}`,
  };
}
export function brollFor(text: string, pool: ShotRecord[]) {
  let best: ShotRecord | undefined;
  let matches: string[] = [];
  for (const s of pool) {
    if (s.status !== 'confirmed' || s.excluded || s.kind === 'audio') continue;
    const keys = [
      ...new Set(
        [s.scene, ...(s.objects ?? []), ...(s.tags ?? []), ...(s.actions ?? []), ...(s.subjects ?? [])].filter(
          (k): k is string => !!k && k.length >= 2 && text.toLowerCase().includes(k.toLowerCase()),
        ),
      ),
    ];
    if (keys.join('').length > matches.join('').length) {
      matches = keys;
      best = s;
    }
  }
  return best ? { shot: best, reason: '与对白匹配：' + matches.join('、') } : undefined;
}
