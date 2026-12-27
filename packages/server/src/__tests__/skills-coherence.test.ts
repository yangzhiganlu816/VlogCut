import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { defaultClipForDoc, updateTrack } from '@vlogcut/core';
import { ProjectStore } from '../project-store.js';
import { startStudioServer } from '../server.js';
import { executeIntelligence } from '../intelligence/operations.js';
import {
  clearKnowledgeCache,
  getKnowledge,
  getStyleCatalogSummary,
  loadKnowledgeBase,
  recommendKnowledge,
  resolveKnowledgeRoot,
} from '../intelligence/knowledge.js';
import {
  applyKnowledgePackUpdate,
  checkKnowledgePackUpdate,
  listKnowledgePackStatus,
  rollbackKnowledgePack,
  scanKnowledgeDirectory,
  sha256Text,
  validateKnowledgeCollection,
} from '../intelligence/knowledge-packs.js';

const VALID_CUSTOM_STYLE = `---
id: styles/custom-tea-ceremony
layer: style
stage_drawer: edit_and_craft
overlay_level: L0
subtitle_preset: none
default_profile: xhs-film-aesthetic
openfilm_templates: []
conflicts_with:
  - openfilm/dynamic-scenes-guide
requires_craft:
  - pacing/breathing-room
banned_filters:
  - teal-orange
evidence_level: user_custom_style
---

# 茶道静谧自定义风格（L0）

- **目的**：用户自定义安静茶席长镜风格。
- **证据级别**：用户自定义（\`user_custom_style\`）
- **来源参考**：用户个人参考片语法归纳。
- **证据边界**：仅约束节奏与零文字原则。

## 量化语法规格（LOOK）
- 单镜 8–20s，零文字，保留倒水原声。

## 适用条件
适合茶席、器物静拍。

## 反例与禁止（BANNED）
- 禁止彩色大框、青橙滤镜与花字贴纸。
`;

const VALID_OFFICIAL_STYLE = `---
id: styles/official-museum-walk
layer: style
stage_drawer: edit_and_craft
overlay_level: L1
subtitle_preset: subtitle-cinema-cn
default_profile: travel-cinematic
openfilm_templates:
  - location-badge
conflicts_with:
  - modules/supplemental-broll-prompting
requires_craft:
  - pacing/breathing-room
  - sound/ambience-and-broll-restraint
banned_filters:
  - teal-orange
evidence_level: editorial_synthesis
---

# 博物馆看展漫步（官方更新包风格）

- **目的**：还原安静看展的展品凝视与低声细语氛围。
- **证据级别**：官方风格包更新（\`editorial_synthesis\`）
- **来源参考**：VlogCut 官方技能更新包。
- **证据边界**：仅提供剪辑语法建议。

## 量化语法规格（LOOK）
- 展品定格 5–10s，角落无框展厅名。

## 适用条件
适合美术馆、博物馆、建筑空间慢游。

## 反例与禁止（BANNED）
- 禁止综艺花字与重节奏电音。
`;

const CONTAMINATED_STYLE = `---
id: styles/bad-remotion-leak
layer: style
stage_drawer: edit_and_craft
overlay_level: L1
subtitle_preset: none
openfilm_templates: []
conflicts_with: []
requires_craft: []
banned_filters: []
evidence_level: contaminated
---

# 污染测试风格

请先运行 npx remotion studio 或 python3 sound.py 生成视频。
`;

test('本地知识库防冲突自检：40+条目、12套风格+4模块、单主路由与冲突剪枝', () => {
  clearKnowledgeCache();
  const root = resolveKnowledgeRoot();
  assert.ok(root, 'knowledge root should resolve');

  const raw = scanKnowledgeDirectory(root, 'factory');
  const issues = validateKnowledgeCollection(raw);
  assert.deepEqual(issues, [], `Expected 0 coherence issues, got ${JSON.stringify(issues)}`);

  const docs = loadKnowledgeBase();
  assert.ok(docs.length >= 40, `Expected >=40 docs, got ${docs.length}`);
  assert.equal(docs.filter((d) => d.category === 'styles').length, 12);
  assert.equal(docs.filter((d) => d.category === 'modules').length, 4);

  const ambient = getKnowledge('styles/ambient-landscape-immersion');
  assert.equal(ambient.overlayLevel, 'L0');
  assert.ok(ambient.conflictGuard?.blockedIds.includes('openfilm/dynamic-scenes-guide'));
  assert.ok(ambient.conflictGuard?.directive.includes('L0'));

  // 同时传入雨景氛围 + openfilm 动画意图：主风格为 L0，必须自动剪枝冲突的 openfilm/dynamic-scenes-guide
  const ambientRecs = recommendKnowledge({ intent: '雨景 氛围风景混剪 openfilm 动画', limit: 8 });
  assert.equal(ambientRecs.filter((r) => r.layer === 'style').length, 1);
  assert.equal(ambientRecs[0].id, 'styles/ambient-landscape-immersion');
  assert.ok(!ambientRecs.some((r) => r.id === 'openfilm/dynamic-scenes-guide'), 'conflicting openfilm guide must be pruned for L0 style');

  const catalog = getStyleCatalogSummary();
  assert.equal(catalog.styles.length, 12);
  assert.equal(catalog.modules.length, 4);
  assert.equal(catalog.precedenceLadder.length, 5);
});

test('timeline.catch_up 识别人工修改/开放批注/锁轨 + 全局本地偏好读取 + 风格门禁带 Fix 拦截', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-skills-gate-'));
  const prefsFile = path.join(dir, 'user-preferences.json');
  const prevPrefsEnv = process.env.VLOGCUT_USER_PREFS_PATH;
  process.env.VLOGCUT_USER_PREFS_PATH = prefsFile;

  fs.writeFileSync(
    prefsFile,
    JSON.stringify({
      preferences: [
        { id: 'gp-1', statement: '默认使用第一版柔黑胶囊字幕 subtitle-pill-cn，保持零 PPT 纪录片风格', confirmedByHuman: true },
        { id: 'gp-unconfirmed', statement: '未确认条目不得生效', confirmedByHuman: false },
      ],
    }),
    'utf8',
  );

  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'gateproj', name: '风格门禁与人机接力测试' });
    const snap0 = await store.loadProject('gateproj');
    let doc = snap0.project;

    // 1. 模拟 AI 先写一次操作，随后人类在 Studio 修改轨道、锁轨并留下批注
    await store.saveProject('gateproj', doc, { source: 'antigravity', action: 'ai_roughcut', summary: 'AI 完成初剪' });
    const mainTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const subTrack = doc.tracks.find((t) => t.kind === 'text') ?? doc.tracks[0];
    subTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'sub-l0-bad',
        type: 'subtitle',
        at: 0,
        duration: 2,
        text: { content: '不该出现在 L0 的字幕', fontSize: 36, fontFamily: 'Microsoft YaHei', color: '#ffffff' },
      }),
    );

    // 挂载一个含厚彩框 + 深色线性渐变的 OpenFilm 场景用于校验 L2 反 PPT & H.264 色带门禁
    const scenesDir = path.join(dir, 'gateproj', 'scenes');
    fs.mkdirSync(scenesDir, { recursive: true });
    fs.writeFileSync(
      path.join(scenesDir, 'ppt_bad.html'),
      `<!doctype html><html><body style="background:linear-gradient(180deg, rgba(0,0,0,0.85), rgba(0,0,0,0.2));"><div style="border: 4px solid #ff00ff;">PPT CARD</div><script>window.film={frame(){}};</script></body></html>`,
      'utf8',
    );
    const overlayTrack = doc.tracks.find((t) => t.kind === 'overlay') ?? mainTrack;
    overlayTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'scene-ppt-bad',
        type: 'scene',
        src: 'scenes/ppt_bad.html',
        at: 0,
        duration: 2,
      }),
    );

    doc = updateTrack(doc, mainTrack.id, { locked: true }).project;
    await store.saveProject('gateproj', doc, { source: 'human', action: 'manual_tweak', summary: '人工微调了主轨并锁定' });
    await store.addAnnotation('gateproj', {
      time: 1.0,
      note: '把这段字幕删掉，保留纯风景',
      author: 'human',
    });

    const catchUp = (await executeIntelligence(store, 'gateproj', 'timeline.catch_up', {})) as {
      hasHumanEditsSinceLastAgent: boolean;
      humanEditsSinceLastAgent: Array<{ summary: string }>;
      openAnnotations: Array<{ note: string }>;
      lockedTracks: Array<{ id: string }>;
    };
    assert.equal(catchUp.hasHumanEditsSinceLastAgent, true);
    assert.ok(catchUp.humanEditsSinceLastAgent.some((e) => e.summary.includes('人工微调')));
    assert.equal(catchUp.openAnnotations.length, 1);
    assert.equal(catchUp.lockedTracks.length, 1);

    // 2. 全局已确认本地偏好在 preferences.get 与 preferences.manage(list) 中可读且自动过滤未确认项
    const prefsRes = (await executeIntelligence(store, 'gateproj', 'preferences.get', {})) as {
      globalConfirmedPreferences: { preferences: Array<{ id: string }> };
    };
    assert.equal(prefsRes.globalConfirmedPreferences.preferences.length, 1);
    assert.equal(prefsRes.globalConfirmedPreferences.preferences[0].id, 'gp-1');

    // 3. knowledge.catalog 可通过 vlog_read 执行
    const catRes = (await executeIntelligence(store, 'gateproj', 'knowledge.catalog', {})) as {
      styles: unknown[];
      modules: unknown[];
    };
    assert.equal(catRes.styles.length, 12);
    assert.equal(catRes.modules.length, 4);

    // 4. review.aesthetic 传入 L0 风格时，必须确定性拦截字幕与场景并附带 Fix: 建议
    const l0Gate = (await executeIntelligence(store, 'gateproj', 'review.aesthetic', {
      styleId: 'styles/ambient-landscape-immersion',
      checks: [{ dimension: 'hook_strength', verdict: 'pass', observation: 'test', evidenceIds: [] }],
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'ok' },
      technicalDecodeOnly: false,
      visualEvidenceInspected: true,
      audioEvidenceInspected: false,
    })) as {
      passed: boolean;
      styleGateFindings: Array<{ ruleId: string; severity: string; fix: string }>;
    };
    assert.equal(l0Gate.passed, false);
    assert.ok(l0Gate.styleGateFindings.some((f) => f.ruleId === 'l0_zero_text_violation' && f.fix.startsWith('Fix:')));
    assert.ok(l0Gate.styleGateFindings.some((f) => f.ruleId === 'l0_scene_overlay_violation' && f.fix.startsWith('Fix:')));
    assert.ok(l0Gate.styleGateFindings.some((f) => f.ruleId === 'ppt_colored_box_cliche' && f.fix.startsWith('Fix:')));
    assert.ok(l0Gate.styleGateFindings.some((f) => f.ruleId === 'h264_linear_gradient_banding' && f.fix.startsWith('Fix:')));
  } finally {
    store.closeAllWatchers();
    if (prevPrefsEnv === undefined) delete process.env.VLOGCUT_USER_PREFS_PATH;
    else process.env.VLOGCUT_USER_PREFS_PATH = prevPrefsEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('三层本地知识包 + GitHub 清单校验更新（SHA-256 篡改拦截、外部框架污染拦截、安全更新、一键回滚且保留 custom/）', async () => {
  const packsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-packs-test-'));
  const factoryRoot = resolveKnowledgeRoot()!;

  // 预先放 1 个合法用户自定义风格 + 1 个被污染的自定义风格（验证自动隔离不崩库）
  const customStylesDir = path.join(packsDir, 'custom', 'styles');
  fs.mkdirSync(customStylesDir, { recursive: true });
  fs.writeFileSync(path.join(customStylesDir, 'custom-tea-ceremony.md'), VALID_CUSTOM_STYLE, 'utf8');
  fs.writeFileSync(path.join(customStylesDir, 'bad-remotion-leak.md'), CONTAMINATED_STYLE, 'utf8');

  let mode: 'valid' | 'bad_hash' | 'contaminated' = 'valid';
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/skills-manifest.json') {
      const manifest =
        mode === 'contaminated'
          ? {
              schemaVersion: 1,
              version: '3.1.0-skills.bad',
              files: [
                {
                  id: 'styles/bad-remotion-leak',
                  path: 'styles/bad-remotion-leak.md',
                  sha256: sha256Text(CONTAMINATED_STYLE),
                },
              ],
            }
          : {
              schemaVersion: 1,
              version: '3.1.0-skills.2',
              changelog: ['新增官方博物馆看展风格'],
              files: [
                {
                  id: 'styles/official-museum-walk',
                  path: 'styles/official-museum-walk.md',
                  sha256: mode === 'bad_hash' ? '0'.repeat(64) : sha256Text(VALID_OFFICIAL_STYLE),
                },
              ],
            };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifest));
      return;
    }
    if (url === '/styles/official-museum-walk.md') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(VALID_OFFICIAL_STYLE);
      return;
    }
    if (url === '/styles/bad-remotion-leak.md') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(CONTAMINATED_STYLE);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const manifestUrl = `http://127.0.0.1:${port}/skills-manifest.json`;

  try {
    // 1. 离线状态检查：custom 合法文件生效，污染文件被隔离
    const status0 = listKnowledgePackStatus(factoryRoot, packsDir);
    assert.equal(status0.counts.customUserStyles, 1);
    assert.equal(status0.counts.quarantined, 1);
    assert.equal(status0.quarantined[0].id, 'styles/bad-remotion-leak');

    // 2. 只读 check 返回精确 diff
    const chk = await checkKnowledgePackUpdate(factoryRoot, { registryUrl: manifestUrl, packsDir });
    assert.equal(chk.hasUpdate, true);
    assert.deepEqual(chk.diff.added, ['styles/official-museum-walk.md']);

    // 3. SHA-256 篡改必须拦截且不污染 official/
    mode = 'bad_hash';
    await assert.rejects(
      applyKnowledgePackUpdate(factoryRoot, { registryUrl: manifestUrl, packsDir }),
      /SHA-256 校验失败/,
    );
    assert.equal(fs.existsSync(path.join(packsDir, 'official')), false);

    // 4. 远端含外部框架污染（npx remotion / python3）必须被防冲突闸门拦截
    mode = 'contaminated';
    await assert.rejects(
      applyKnowledgePackUpdate(factoryRoot, { registryUrl: manifestUrl, packsDir }),
      /防冲突与安全闸门拦截/,
    );
    assert.equal(fs.existsSync(path.join(packsDir, 'official')), false);

    // 5. 合法包更新成功并合并进 loadKnowledgeBase
    mode = 'valid';
    const upd = await applyKnowledgePackUpdate(factoryRoot, { registryUrl: manifestUrl, packsDir });
    assert.equal(upd.updated, true);
    assert.equal(upd.version, '3.1.0-skills.2');
    clearKnowledgeCache();
    const mergedDocs = loadKnowledgeBase(packsDir);
    assert.ok(mergedDocs.some((d) => d.id === 'styles/official-museum-walk' && d.sourceLayer === 'official'));
    assert.ok(mergedDocs.some((d) => d.id === 'styles/custom-tea-ceremony' && d.sourceLayer === 'custom'));

    // 6. 一键回滚至出厂库后，official 清除、custom/ 完好无损
    const rb = rollbackKnowledgePack({ packsDir, toFactory: true });
    assert.equal(rb.rolledBack, true);
    assert.equal(rb.customPreserved, true);
    clearKnowledgeCache();
    const afterRollback = loadKnowledgeBase(packsDir);
    assert.ok(!afterRollback.some((d) => d.id === 'styles/official-museum-walk'));
    assert.ok(afterRollback.some((d) => d.id === 'styles/custom-tea-ceremony' && d.sourceLayer === 'custom'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    clearKnowledgeCache();
    fs.rmSync(packsDir, { recursive: true, force: true });
  }
});

test('相对 baseUrl 清单解析 + Studio /api/system/skills/* 端点安全校验与 check/update/rollback 全闭环', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-skills-http-'));
  const packsDir = path.join(dir, 'packs');
  const projectsDir = path.join(dir, 'projects');
  fs.mkdirSync(packsDir, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  const prevPacksEnv = process.env.VLOGCUT_SKILLS_PACK_DIR;
  process.env.VLOGCUT_SKILLS_PACK_DIR = packsDir;

  const mockServer = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/assets/skills-manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          schemaVersion: 1,
          version: '3.1.0-beta.2-skills.99',
          baseUrl: './editorial-knowledge/',
          changelog: ['测试相对 baseUrl 官方清单解析'],
          files: [
            {
              id: 'styles/official-museum-walk',
              path: 'styles/official-museum-walk.md',
              sha256: sha256Text(VALID_OFFICIAL_STYLE),
            },
          ],
        }),
      );
      return;
    }
    if (url === '/assets/editorial-knowledge/styles/official-museum-walk.md') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(VALID_OFFICIAL_STYLE);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const mockAddr = mockServer.address();
  const mockPort = typeof mockAddr === 'object' && mockAddr ? mockAddr.port : 0;
  const manifestUrl = `http://127.0.0.1:${mockPort}/assets/skills-manifest.json`;

  const srv = await startStudioServer({ projectsDir, port: 0 });
  try {
    // 1. 只读 status 接口立即可用且返回默认 GitHub 清单源
    const statusRes = await fetch(`${srv.url}/api/system/skills/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      registryUrl: string | null;
      counts: { styles: number; modules: number };
    };
    assert.ok(statusJson.registryUrl?.includes('yangzhiganlu816/VlogCut'));
    assert.equal(statusJson.counts.styles, 12);
    assert.equal(statusJson.counts.modules, 4);

    // 2. 写/联网接口必须拦截缺少 X-Vlogcut-Confirm: studio 的请求
    const forbiddenRes = await fetch(`${srv.url}/api/system/skills/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registryUrl: manifestUrl }),
    });
    assert.equal(forbiddenRes.status, 403);

    const studioHeaders = {
      'Content-Type': 'application/json',
      Origin: srv.url,
      'X-Vlogcut-Confirm': 'studio',
    };

    // 3. check -> update (验证 ./editorial-knowledge/ 相对路径解析) -> rollback
    const checkRes = await fetch(`${srv.url}/api/system/skills/check`, {
      method: 'POST',
      headers: studioHeaders,
      body: JSON.stringify({ registryUrl: manifestUrl }),
    });
    assert.equal(checkRes.status, 200);
    const checkJson = (await checkRes.json()) as { hasUpdate: boolean; diff: { added: string[] } };
    assert.equal(checkJson.hasUpdate, true);
    assert.deepEqual(checkJson.diff.added, ['styles/official-museum-walk.md']);

    const updRes = await fetch(`${srv.url}/api/system/skills/update`, {
      method: 'POST',
      headers: studioHeaders,
      body: JSON.stringify({ registryUrl: manifestUrl }),
    });
    assert.equal(updRes.status, 200);
    const updJson = (await updRes.json()) as { updated: boolean; status: { officialVersion: string; counts: { officialOverrides: number } } };
    assert.equal(updJson.updated, true);
    assert.equal(updJson.status.officialVersion, '3.1.0-beta.2-skills.99');
    assert.equal(updJson.status.counts.officialOverrides, 1);

    const rbRes = await fetch(`${srv.url}/api/system/skills/rollback`, {
      method: 'POST',
      headers: studioHeaders,
      body: JSON.stringify({ toFactory: true }),
    });
    assert.equal(rbRes.status, 200);
    const rbJson = (await rbRes.json()) as { rolledBack: boolean; status: { officialVersion: string | null } };
    assert.equal(rbJson.rolledBack, true);
    assert.equal(rbJson.status.officialVersion, null);
  } finally {
    await srv.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    clearKnowledgeCache();
    if (prevPacksEnv === undefined) delete process.env.VLOGCUT_SKILLS_PACK_DIR;
    else process.env.VLOGCUT_SKILLS_PACK_DIR = prevPacksEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
