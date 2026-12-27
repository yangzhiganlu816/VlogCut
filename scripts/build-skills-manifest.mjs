import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const knowledgeRoot = path.join(repoRoot, 'assets', 'editorial-knowledge');
const outPath = path.join(repoRoot, 'assets', 'skills-manifest.json');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

function parseSimpleFrontmatter(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw.replace(/^\uFEFF/, ''));
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(line.trim());
    if (kv && !kv[2].startsWith('[')) out[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
}

const files = [];
for (const cat of ['styles', 'modules']) {
  const dir = path.join(knowledgeRoot, cat);
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    const abs = path.join(dir, file);
    const content = fs.readFileSync(abs, 'utf8');
    const fm = parseSimpleFrontmatter(content);
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    files.push({
      id: `${cat}/${file.replace(/\.md$/, '')}`,
      path: `${cat}/${file}`,
      sha256,
      layer: fm.layer || (cat === 'styles' ? 'style' : 'module'),
      overlayLevel: fm.overlay_level || 'L1',
    });
  }
}

const manifest = {
  schemaVersion: 1,
  version: `${pkg.version}-skills.1`,
  publishedAt: new Date().toISOString(),
  baseUrl: './editorial-knowledge/',
  changelog: [
    '新增 12 套纯本地风格提示词卡（L0–L3，含 LOOK 量化语法、BANNED 反默认黑名单与声明式互斥表）',
    '新增 4 个提纯按需休眠模块（参考片学语法、视觉连续性圣经、缺料补图提示词、OpenFilm 动态视觉词典）',
    '对齐内置 7 套 Vlog 题材画像默认值、单点真相字幕/防色带规范、官方 GitHub 清单源与防二次母带压缩纪律',
  ],
  files,
};

fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Generated ${outPath} (${files.length} curated skill files, version=${manifest.version})`);
