import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface KnowledgeDoc {
  id: string;
  category: string;
  title: string;
  summary: string;
  body: string;
  tags: string[];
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

function resolveKnowledgeRoot(): string | null {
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

export function loadKnowledgeBase(): KnowledgeDoc[] {
  if (cachedDocs) return cachedDocs;
  const root = resolveKnowledgeRoot();
  if (!root) return [];

  const docs: KnowledgeDoc[] = [];
  for (const cat of fs.readdirSync(root)) {
    const dir = path.join(root, cat);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.md')) continue;
      const body = fs.readFileSync(path.join(dir, file), 'utf8').trim();
      const firstLine = body.split(/\r?\n/)[0]?.replace(/^#\s*/, '').trim() || file;
      const summaryLine = body.split(/\r?\n/).find((l) => l.includes('目的')) ?? '';
      const id = `${cat}/${file.replace(/\.md$/, '')}`;
      docs.push({
        id,
        category: cat,
        title: firstLine,
        summary: summaryLine.replace(/[-*]+\s*\*\*目的\*\*[：:]\s*/, '').trim(),
        body,
        tags: [cat, ...file.replace(/\.md$/, '').split('-')],
      });
    }
  }
  cachedDocs = docs;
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
      const hay = `${d.id} ${d.title} ${d.summary} ${d.body}`.toLowerCase();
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
  if (intent.includes('travel') || intent.includes('place') || intent.includes('establish')) {
    ids.add('storytelling/establishing-shot');
    ids.add('sound/j-cut-and-l-cut');
    ids.add('continuity/match-cut');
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
  return [...ids]
    .map((id) => all.find((d) => d.id === id))
    .filter((d): d is KnowledgeDoc => Boolean(d))
    .slice(0, context.limit ?? 4)
    .map(({ body: _b, ...meta }) => meta);
}
