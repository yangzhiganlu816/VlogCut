import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearKnowledgeCache,
  loadKnowledgeBase,
  recommendKnowledge,
  resolveKnowledgeRoot,
  validateKnowledgeCollection,
} from '../packages/server/dist/index.js';
import {
  FORBIDDEN_CONTAMINATION_PATTERNS,
  scanKnowledgeDirectory,
} from '../packages/server/dist/intelligence/knowledge-packs.js';
import { VLOGCUT_MCP_INSTRUCTIONS } from '../packages/mcp/dist/instructions.js';
import { encode } from 'gpt-tokenizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

process.env.VLOGCUT_ROOT = repoRoot;
clearKnowledgeCache();

const root = resolveKnowledgeRoot();
assert.ok(root, 'assets/editorial-knowledge directory must exist');

// 1. 全量出厂知识库静态与互斥一致性检查
const rawEntries = scanKnowledgeDirectory(root, 'factory');
const issues = validateKnowledgeCollection(rawEntries);
assert.deepEqual(issues, [], `Knowledge coherence issues detected: ${JSON.stringify(issues, null, 2)}`);

const docs = loadKnowledgeBase();
const styles = docs.filter((d) => d.category === 'styles');
const modules = docs.filter((d) => d.category === 'modules');
assert.ok(docs.length >= 40, `Expected >=40 editorial knowledge docs, got ${docs.length}`);
assert.equal(styles.length, 12, `Expected 12 local style playbooks, got ${styles.length}`);
assert.equal(modules.length, 4, `Expected 4 curated optional modules, got ${modules.length}`);

// 2. 验证 assets/skills-manifest.json SHA-256 全部一致
const manifestPath = path.join(repoRoot, 'assets', 'skills-manifest.json');
assert.ok(fs.existsSync(manifestPath), 'assets/skills-manifest.json must exist (run npm run build:skills-manifest)');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.files.length, styles.length + modules.length, 'skills-manifest.json count mismatch');
for (const entry of manifest.files) {
  const fileAbs = path.join(root, entry.path);
  assert.ok(fs.existsSync(fileAbs), `Manifest file missing: ${entry.path}`);
  const actualHash = crypto.createHash('sha256').update(fs.readFileSync(fileAbs, 'utf8')).digest('hex');
  assert.equal(actualHash, entry.sha256, `Manifest SHA-256 mismatch for ${entry.path}`);
}

// 3. 验证 shared Skill 与 MCP Instructions 零外部框架残留
for (const rel of ['integrations/shared/SKILL.md', 'integrations/shared/director-protocol.md']) {
  const txt = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  for (const rule of FORBIDDEN_CONTAMINATION_PATTERNS) {
    assert.ok(!rule.pattern.test(txt), `${rel} contains forbidden pattern [${rule.id}]`);
  }
}
for (const rule of FORBIDDEN_CONTAMINATION_PATTERNS) {
  assert.ok(!rule.pattern.test(VLOGCUT_MCP_INSTRUCTIONS), `MCP instructions contains forbidden pattern [${rule.id}]`);
}
const instructionsTokens = encode(VLOGCUT_MCP_INSTRUCTIONS).length;
assert.ok(instructionsTokens <= 650, `MCP instructions too large (${instructionsTokens} tokens > 650)`);

// 4. 路由单主风格与互斥剪枝回归
const probeIntents = [
  { intent: '雨景 氛围风景混剪 无对白', expectedStyle: 'styles/ambient-landscape-immersion' },
  { intent: '高三校园日常 vlog', expectedStyle: 'styles/authentic-campus-daily' },
  { intent: '旅行公路风光纪录片', expectedStyle: 'styles/travel-documentary-cinematic' },
  { intent: '人物志 深度传记', expectedStyle: 'styles/portrait-biography-essay' },
  { intent: '软件产品演示 科普教程', expectedStyle: 'styles/knowledge-explainer-clean' },
];
for (const tc of probeIntents) {
  const recs = recommendKnowledge({ intent: tc.intent, limit: 8 });
  const recStyles = recs.filter((r) => r.layer === 'style');
  assert.equal(recStyles.length, 1, `Intent "${tc.intent}" should route to exactly 1 primary style, got ${recStyles.map((s) => s.id).join(',')}`);
  assert.equal(recStyles[0].id, tc.expectedStyle, `Intent "${tc.intent}" expected ${tc.expectedStyle}, got ${recStyles[0].id}`);
  const blocked = new Set(recStyles[0].conflictsWith);
  for (const r of recs) {
    assert.ok(!blocked.has(r.id), `Intent "${tc.intent}" returned conflicting doc ${r.id} alongside ${recStyles[0].id}`);
  }
}

console.log(
  `Skills coherence gate PASSED: ${docs.length} docs (${styles.length} styles, ${modules.length} modules), MCP instructions=${instructionsTokens} tokens, manifest SHA-256 verified, 0 conflicts, 0 contamination.`,
);
