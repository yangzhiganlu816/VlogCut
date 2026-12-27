import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadMergedRawKnowledgeEntries,
  parseYamlFrontmatter,
  PRECEDENCE_LADDER,
  type KnowledgeLayer,
  type KnowledgeSourceLayer,
  type OverlayLevel,
} from './knowledge-packs.js';

export interface KnowledgeConflictGuard {
  precedenceLadder: readonly string[];
  activeLayer: KnowledgeLayer;
  activeOverlayLevel?: OverlayLevel;
  subtitlePreset?: string;
  openfilmTemplates: string[];
  blockedIds: string[];
  requiredCraftIds: string[];
  bannedFilters: string[];
  directive: string;
}

export interface KnowledgeDoc {
  id: string;
  category: string;
  title: string;
  summary: string;
  body: string;
  tags: string[];
  layer: KnowledgeLayer;
  stageDrawer?: string;
  overlayLevel?: OverlayLevel;
  subtitlePreset?: string;
  defaultProfile?: string;
  openfilmTemplates: string[];
  conflictsWith: string[];
  requiresCraft: string[];
  bannedFilters: string[];
  sourceLayer: KnowledgeSourceLayer;
  evidenceLevel?: string;
  evidenceBoundary?: string;
  sources?: string;
  applicableConditions?: string;
  antiPatterns?: string;
  conflictGuard?: KnowledgeConflictGuard;
}

function resolveModuleDir(): string {
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  if (typeof __dirname === 'string' && __dirname) {
    return __dirname;
  }
  return process.cwd();
}

export function resolveKnowledgeRoot(): string | null {
  const here = resolveModuleDir();
  const candidates = [
    process.env.VLOGCUT_ROOT ? path.join(path.resolve(process.env.VLOGCUT_ROOT), 'assets', 'editorial-knowledge') : '',
    path.resolve(here, '..', 'assets', 'editorial-knowledge'),
    path.resolve(here, '..', '..', 'assets', 'editorial-knowledge'),
    path.resolve(here, '..', '..', '..', '..', 'assets', 'editorial-knowledge'),
    path.resolve(path.dirname(process.execPath), '..', 'assets', 'editorial-knowledge'),
    path.resolve(path.dirname(process.execPath), 'assets', 'editorial-knowledge'),
    path.resolve(process.cwd(), 'assets', 'editorial-knowledge'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isDirectory()) ?? null;
}

let cachedDocs: KnowledgeDoc[] | null = null;
let cachedPacksRootSig: string | null = null;

export function clearKnowledgeCache(): void {
  cachedDocs = null;
  cachedPacksRootSig = null;
}

function extractSection(body: string, heading: string): string | undefined {
  const re = new RegExp(`##\\s*[^\\n]*${heading}[^\\n]*\\r?\\n([\\s\\S]*?)(?=\\r?\\n##\\s|$)`);
  const m = re.exec(body);
  return m?.[1]?.trim().slice(0, 260) || undefined;
}

function inferLayer(cat: string, rawLayer?: string): KnowledgeLayer {
  if (rawLayer === 'constitution' || rawLayer === 'style' || rawLayer === 'craft' || rawLayer === 'module') {
    return rawLayer;
  }
  if (cat === 'styles') return 'style';
  if (cat === 'modules') return 'module';
  return 'craft';
}

function inferOverlayLevel(raw?: string): OverlayLevel | undefined {
  return raw === 'L0' || raw === 'L1' || raw === 'L2' || raw === 'L3' ? raw : undefined;
}

function buildConflictGuard(doc: Omit<KnowledgeDoc, 'conflictGuard'>): KnowledgeConflictGuard | undefined {
  if (doc.layer !== 'style' && doc.layer !== 'module') return undefined;
  const blockedText = doc.conflictsWith.length
    ? `已自动屏蔽冲突规则：${doc.conflictsWith.join('、')}`
    : '无强互斥条目';
  const overlayHint =
    doc.overlayLevel === 'L0'
      ? '当前为 L0 零文字风格：严禁插入片头大字、字幕轨或 OpenFilm 卡片（除非 L1 用户本次对话明确点名要求）。'
      : doc.overlayLevel === 'L1'
        ? '当前为 L1 极简无框风格：仅允许无框白字与极克制节点标，严禁彩框、贴纸和 PPT 卡片。'
        : doc.overlayLevel === 'L2'
          ? '当前为 L2 纪录片克制落款风格：叠层占地 <=15% 退居边角，字幕默认 subtitle-pill-cn，严禁整屏暗纱与彩色大框。'
          : doc.overlayLevel === 'L3'
            ? '当前为 L3 结构化轻目录与按需图解风格：仅在实拍无法解释关系时使用 OpenFilm，严禁用卡片替代真实录屏证据。'
            : '请严格遵循 5 级优先级金字塔，不得与已激活主风格冲突。';
  return {
    precedenceLadder: PRECEDENCE_LADDER,
    activeLayer: doc.layer,
    activeOverlayLevel: doc.overlayLevel,
    subtitlePreset: doc.subtitlePreset,
    openfilmTemplates: doc.openfilmTemplates,
    blockedIds: doc.conflictsWith,
    requiredCraftIds: doc.requiresCraft,
    bannedFilters: doc.bannedFilters,
    directive: `【防左右脑互搏门禁】${overlayHint}${blockedText}。单主风格制：若需与另一风格混搭，请按时间段隔离，严禁在同一镜头叠用两套风格。`,
  };
}

export function loadKnowledgeBase(packsDir?: string): KnowledgeDoc[] {
  const sig = `${packsDir ?? ''}|${process.env.VLOGCUT_SKILLS_PACK_DIR ?? ''}|${process.env.VLOGCUT_ROOT ?? ''}`;
  if (cachedDocs && cachedPacksRootSig === sig) return cachedDocs;
  const root = resolveKnowledgeRoot();
  if (!root) return [];

  const { entries } = loadMergedRawKnowledgeEntries(root, packsDir);
  const docs: KnowledgeDoc[] = [];

  for (const entry of entries) {
    const parsed = parseYamlFrontmatter(entry.rawContent);
    const body = parsed.bodyWithoutFrontmatter.trim();
    const lines = body.split(/\r?\n/);
    const firstLine = lines.find((l) => l.startsWith('#'))?.replace(/^#\s*/, '').trim() || entry.id;
    const summaryLine = lines.find((l) => l.includes('目的')) ?? '';
    const evidenceLine = lines.find((l) => l.includes('证据级别')) ?? '';
    const boundaryLine = lines.find((l) => l.includes('证据边界')) ?? '';
    const sourceLine = lines.find((l) => l.startsWith('- **来源参考**')) ?? '';
    const layer = inferLayer(entry.category, parsed.scalars.layer);
    const overlayLevel = inferOverlayLevel(parsed.scalars.overlay_level);
    const baseDoc: Omit<KnowledgeDoc, 'conflictGuard'> = {
      id: entry.id,
      category: entry.category,
      title: firstLine,
      summary: summaryLine.replace(/[-*]+\s*\*\*目的\*\*[：:]\s*/, '').trim(),
      body: entry.rawContent.trim(),
      tags: [
        entry.category,
        layer,
        ...(overlayLevel ? [overlayLevel.toLowerCase()] : []),
        ...entry.id.split('/')[1].split('-'),
      ],
      layer,
      stageDrawer: parsed.scalars.stage_drawer,
      overlayLevel,
      subtitlePreset: parsed.scalars.subtitle_preset,
      defaultProfile: parsed.scalars.default_profile,
      openfilmTemplates: parsed.lists.openfilm_templates ?? [],
      conflictsWith: parsed.lists.conflicts_with ?? [],
      requiresCraft: parsed.lists.requires_craft ?? [],
      bannedFilters: parsed.lists.banned_filters ?? [],
      sourceLayer: entry.sourceLayer,
      evidenceLevel:
        parsed.scalars.evidence_level ||
        (evidenceLine ? evidenceLine.replace(/[-*]+\s*\*\*证据级别\*\*[：:]\s*/, '').trim() : undefined),
      evidenceBoundary: boundaryLine ? boundaryLine.replace(/[-*]+\s*\*\*证据边界\*\*[：:]\s*/, '').trim() : undefined,
      sources: sourceLine ? sourceLine.replace(/[-*]+\s*\*\*来源参考\*\*[：:]\s*/, '').trim() : extractSection(body, '来源参考'),
      applicableConditions: extractSection(body, '适用条件'),
      antiPatterns: extractSection(body, '反例'),
    };
    docs.push({
      ...baseDoc,
      conflictGuard: buildConflictGuard(baseDoc),
    });
  }
  cachedDocs = docs;
  cachedPacksRootSig = sig;
  return docs;
}

export function searchKnowledge(query: string, category?: string, limit = 6) {
  const docs = loadKnowledgeBase().filter((d) => !category || d.category === category);
  const q = query.trim().toLowerCase();
  if (!q) {
    return docs.slice(0, limit).map(({ body: _b, ...meta }) => meta);
  }
  const tokens = q.split(/[\s,，、/]+/).filter(Boolean);
  const scored = docs
    .map((d) => {
      const hay = `${d.id} ${d.title} ${d.summary} ${d.tags.join(' ')} ${d.body}`.toLowerCase();
      const score = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { doc: d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ doc: { body: _b, ...meta }, score }) => ({ ...meta, score }));
}

export function getKnowledge(id: string): KnowledgeDoc {
  const doc = loadKnowledgeBase().find((d) => d.id === id);
  if (!doc) throw Error('未找到剪辑知识条目：' + id);
  return doc;
}

export function getStyleCatalogSummary() {
  const docs = loadKnowledgeBase();
  return {
    precedenceLadder: PRECEDENCE_LADDER,
    styles: docs
      .filter((d) => d.category === 'styles')
      .map((d) => ({
        id: d.id,
        title: d.title,
        overlayLevel: d.overlayLevel ?? 'L1',
        subtitlePreset: d.subtitlePreset ?? 'none',
        conflictsWith: d.conflictsWith,
        sourceLayer: d.sourceLayer,
      })),
    modules: docs
      .filter((d) => d.category === 'modules')
      .map((d) => ({
        id: d.id,
        title: d.title,
        stageDrawer: d.stageDrawer ?? 'optional',
        sourceLayer: d.sourceLayer,
      })),
  };
}

function pickPrimaryStyleId(haystack: string): string | null {
  if (/rain|ambient|immersion|scenic|silence|静谧|氛围|雨景|风景混剪|空镜|沉溺/.test(haystack)) {
    return 'styles/ambient-landscape-immersion';
  }
  if (/campus|high school|student|daily|高三|校园|高中|大学|日常/.test(haystack)) {
    return 'styles/authentic-campus-daily';
  }
  if (/biography|portrait|profile|founder|人物志|传记|人物专题|奥特曼/.test(haystack)) {
    return 'styles/portrait-biography-essay';
  }
  if (/study with me|companion|desk|white noise|学习陪伴|书桌沉浸|自习|专注流/.test(haystack)) {
    return 'styles/study-work-companion';
  }
  if (/food|street|eat|restaurant|cook|美食|探店|夜市|料理|烟火/.test(haystack)) {
    return 'styles/food-street-warmth';
  }
  if (/night|neon|city walk|扫街|夜游|雨夜|夜景/.test(haystack)) {
    return 'styles/city-night-walk';
  }
  if (/hike|hiking|mountain|trail|camp|徒步|登山|露营|山野/.test(haystack)) {
    return 'styles/outdoor-hiking-field';
  }
  if (/friends|party|gathering|聚会|朋友|团建|毕业/.test(haystack)) {
    return 'styles/friends-gathering-candid';
  }
  if (/solo|cozy|slow life|home|独居|居家|慢日常|一人食/.test(haystack)) {
    return 'styles/solo-cozy-slowlife';
  }
  if (/concert|live|festival|sport|event|演出|赛事|活动|音乐节|晚会/.test(haystack)) {
    return 'styles/event-live-energy';
  }
  if (/tech|product|software|demo|app|explain|knowledge|science|tutorial|评测|数码|软件|介绍|科普|原理|讲解|教程/.test(haystack)) {
    return 'styles/knowledge-explainer-clean';
  }
  if (/travel|roadtrip|landscape|documentary|旅行|风光|纪录|公路/.test(haystack)) {
    return 'styles/travel-documentary-cinematic';
  }
  return null;
}

export function recommendKnowledge(context: {
  stage?: string;
  intent?: string;
  genre?: string;
  hasDialogue?: boolean;
  hasMusic?: boolean;
  limit?: number;
}) {
  const ids = new Set<string>();
  const intent = (context.intent ?? '').toLowerCase();
  const genre = (context.genre ?? '').toLowerCase();
  const haystack = `${intent} ${genre}`.trim();

  // 1. 单主风格路由（同一推荐结果最多命中 1 个 styles/*，彻底防止风格打架）
  const primaryStyleId = pickPrimaryStyleId(haystack);
  if (primaryStyleId) ids.add(primaryStyleId);

  // 2. 保留向后兼容的 creators/* 与工艺卡精准映射
  if (/tech|product|software|demo|app|评测|数码|软件|介绍/.test(haystack)) {
    ids.add('creators/tech-product-craft');
    ids.add('visual/typography-color-hierarchy');
    ids.add('openfilm/dynamic-scenes-guide');
  }
  if (/explain|knowledge|science|tutorial|科普|原理|讲解|教程/.test(haystack)) {
    ids.add('creators/knowledge-explainer-craft');
    ids.add('openfilm/dynamic-scenes-guide');
    ids.add('visual/typography-color-hierarchy');
  }
  if (/travel|place|establish|landscape|旅行|风光|纪录/.test(haystack)) {
    ids.add('creators/travel-landscape-craft');
    ids.add('storytelling/establishing-shot');
    ids.add('sound/j-cut-and-l-cut');
    ids.add('continuity/match-cut');
  }
  if (/daily|campus|life|walk|日常|校园|生活/.test(haystack)) {
    ids.add('creators/daily-life-campus-craft');
    ids.add('sound/ambience-and-broll-restraint');
  }
  if (/talk|speech|portrait|doc|commercial|口播|人物|商业|创意/.test(haystack)) {
    ids.add('creators/talking-head-doc-commercial');
    ids.add('dialogue/dialogue-integrity');
  }
  if (/reference|learn style|参考片|学风格|拆解风格/.test(haystack)) {
    ids.add('modules/reference-style-learner');
  }
  if (/continuity|bible|pixel|多章节|连续性|视觉圣经|统一画风/.test(haystack)) {
    ids.add('modules/visual-continuity-bible');
  }
  if (/b-roll prompt|生图|豆包|补镜|插画提示词|像素图/.test(haystack)) {
    ids.add('modules/supplemental-broll-prompting');
  }
  if (/openfilm|animation|scene|canvas|svg|webgl|mg|动效|动态场景/.test(haystack)) {
    ids.add('openfilm/dynamic-scenes-guide');
    ids.add('modules/openfilm-motion-dictionary');
  }
  if (/sound|audio|mix|duck|voice|声音|混音|旁白|环境声/.test(haystack)) {
    ids.add('sound/layering-ducking-bridges');
  }
  if (intent.includes('action') || intent.includes('pace') || intent.includes('montage')) {
    ids.add('continuity/cut-on-action');
    ids.add('pacing/montage-and-parallel');
  }
  if (intent.includes('pause') || intent.includes('emotion') || intent.includes('breath')) {
    ids.add('pacing/breathing-room');
    ids.add('composition/shot-scale-progression');
  }
  if (context.hasDialogue) ids.add('dialogue/dialogue-integrity');
  if (context.hasMusic) ids.add('music/music-entry-and-ducking');
  if (context.stage === 'REVIEWING' || context.stage === 'REVISING') {
    ids.add('review/self-review-checklist');
    ids.add('visual/typography-color-hierarchy');
  }
  if (
    context.stage === 'INSPECT_ONLY' ||
    context.stage === 'SELECTS' ||
    context.stage === 'INSPECT_READY' ||
    context.stage === 'SELECTS_READY' ||
    context.stage === 'SEMANTIC_REVIEW' ||
    context.stage === 'STORY_DESIGN' ||
    context.stage === 'SHOT_SELECTION'
  ) {
    ids.add('storytelling/take-comparison-and-authenticity');
    ids.add('storytelling/event-narrative-organization');
    ids.add('sound/ambience-and-broll-restraint');
    ids.add('dialogue/dialogue-integrity');
  }
  if (!ids.size) {
    ids.add('storytelling/opening-and-ending');
    ids.add('composition/shot-scale-progression');
    ids.add('sound/j-cut-and-l-cut');
  }

  const all = loadKnowledgeBase();
  const byId = new Map(all.map((d) => [d.id, d]));

  // 3. 确定性冲突剪枝：若已命中唯一主风格，自动移除其 conflictsWith 列表中的所有互斥条目！
  const primaryDoc = primaryStyleId ? byId.get(primaryStyleId) : undefined;
  const blocked = new Set<string>(primaryDoc?.conflictsWith ?? []);
  const selected: KnowledgeDoc[] = [];
  let hasStyle = false;

  for (const id of ids) {
    const doc = byId.get(id);
    if (!doc) continue;
    if (doc.layer === 'style') {
      if (hasStyle) continue;
      hasStyle = true;
    } else if (blocked.has(doc.id)) {
      continue;
    }
    selected.push(doc);
  }

  return selected
    .slice(0, context.limit ?? 4)
    .map(({ body: _b, ...meta }) => meta);
}
