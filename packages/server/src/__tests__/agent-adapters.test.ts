import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addClip, createEmptyProject, isAiActor, updateTrack } from '@vlogcut/core';
import {
  AGENT_REGISTRY,
  agentStatus,
  agentTargets,
  configureAgent,
  configureGenericJson,
  isAgentTarget,
  type Roots,
} from '../agent-setup.js';
import { getAgentDiagnostics, getIntegrationInfo, startStudioServer } from '../server.js';

function makeFixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-agents-'));
  const roots: Roots = {
    home,
    platform: 'win32',
    appData: path.join(home, 'AppData', 'Roaming'),
    xdgConfigHome: path.join(home, '.config'),
  };
  const info = getIntegrationInfo(4991, path.join(home, 'projects'));
  return { home, roots, info };
}

test('6 mainstream agents (cursor/windsurf/claude-desktop/gemini-cli/vscode/opencode): install, schema, isolation & restore', () => {
  const { home, roots, info } = makeFixture();
  try {
    // Antigravity config dir alone must NOT trigger false detection for gemini-cli
    fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
    assert.equal(agentStatus(info, 'antigravity', roots).detected, true);
    assert.equal(agentStatus(info, 'gemini-cli', roots).detected, false);

    // 1. Standard mcpServers JSON agents with backup+restore
    for (const target of ['cursor', 'windsurf', 'claude-desktop'] as const) {
      const initial = agentStatus(info, target, roots);
      assert.equal(initial.detected, false);
      const original = JSON.stringify({ mcpServers: { other: { command: 'echo' } }, userPref: true }, null, 2);
      fs.mkdirSync(path.dirname(initial.config), { recursive: true });
      fs.writeFileSync(initial.config, original, 'utf8');

      const ready = agentStatus(info, target, roots);
      assert.equal(ready.detected, true);
      const installed = configureAgent(info, target, 'install', ready.version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      const skillBody = fs.readFileSync(path.join(installed.skill, 'SKILL.md'), 'utf8');
      assert.ok(!skillBody.includes('{{AGENT_LABEL}}') && !skillBody.includes('{{CONFIG_HINT}}'));
      assert.match(skillBody, /VlogCut Beta 2 ·/);
      assert.equal(fs.existsSync(path.join(installed.skill, 'shared', 'SKILL.md')), false);
      assert.ok(fs.existsSync(path.join(installed.skill, 'shared', 'director-protocol.md')));
      assert.ok(fs.existsSync(initial.config + '.vlogcut-backup'));

      const parsed = JSON.parse(fs.readFileSync(initial.config, 'utf8'));
      assert.equal(parsed.mcpServers.other.command, 'echo');
      assert.equal(parsed.mcpServers.vlogcut.env.VLOGCUT_AGENT_SOURCE, target);
      assert.throws(() => configureAgent(info, target, 'install', installed.version!, roots), /拒绝覆盖/);

      const restored = configureAgent(info, target, 'restore', installed.version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      assert.equal(fs.readFileSync(initial.config, 'utf8'), original);
      assert.ok(!fs.existsSync(path.join(installed.skill, 'SKILL.md')));
    }

    // 2. VS Code (Copilot): uses "servers" + type:"stdio", skill in ~/.copilot/skills/vlogcut
    {
      const initial = agentStatus(info, 'vscode', roots);
      assert.match(initial.config, /Code[\\/]User[\\/]mcp\.json$/);
      assert.match(initial.skill, /\.copilot[\\/]skills[\\/]vlogcut$/);
      const original = JSON.stringify({ servers: { existing: { type: 'stdio', command: 'foo' } } }, null, 2);
      fs.mkdirSync(path.dirname(initial.config), { recursive: true });
      fs.writeFileSync(initial.config, original, 'utf8');

      const installed = configureAgent(info, 'vscode', 'install', agentStatus(info, 'vscode', roots).version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      const parsed = JSON.parse(fs.readFileSync(initial.config, 'utf8'));
      assert.equal(parsed.servers.vlogcut.type, 'stdio');
      assert.equal(parsed.servers.vlogcut.env.VLOGCUT_AGENT_SOURCE, 'vscode');
      assert.equal(parsed.servers.existing.command, 'foo');
      assert.ok(fs.existsSync(path.join(installed.skill, 'SKILL.md')));

      const restored = configureAgent(info, 'vscode', 'restore', installed.version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      assert.equal(fs.readFileSync(initial.config, 'utf8'), original);
      assert.ok(!fs.existsSync(path.join(installed.skill, 'SKILL.md')));
    }

    // 3. Gemini CLI: surgical entry-only management in ~/.gemini/settings.json
    {
      const p = agentStatus(info, 'gemini-cli', roots);
      assert.match(p.config, /\.gemini[\\/]settings\.json$/);
      fs.writeFileSync(p.config, JSON.stringify({ theme: 'dark', mcpServers: { keep: { command: 'x' } } }), 'utf8');
      assert.equal(agentStatus(info, 'gemini-cli', roots).detected, true);

      const installed = configureAgent(info, 'gemini-cli', 'install', agentStatus(info, 'gemini-cli', roots).version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      assert.equal(fs.existsSync(p.config + '.vlogcut-backup'), false);

      const mutated = JSON.parse(fs.readFileSync(p.config, 'utf8'));
      assert.equal(mutated.mcpServers.vlogcut.env.VLOGCUT_AGENT_SOURCE, 'gemini-cli');
      mutated.theme = 'light';
      fs.writeFileSync(p.config, JSON.stringify(mutated), 'utf8');

      const restored = configureAgent(info, 'gemini-cli', 'restore', agentStatus(info, 'gemini-cli', roots).version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      const finalDoc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
      assert.equal(finalDoc.theme, 'light');
      assert.equal(finalDoc.mcpServers.keep.command, 'x');
      assert.equal(finalDoc.mcpServers.vlogcut, undefined);
    }

    // 4. OpenCode: uses "mcp" + type:"local" + command:[...] + environment + surgical entry-only restore
    {
      const p = agentStatus(info, 'opencode', roots);
      assert.match(p.config, /opencode[\\/]opencode\.json$/);
      fs.mkdirSync(path.dirname(p.config), { recursive: true });
      fs.writeFileSync(p.config, JSON.stringify({ model: 'gpt-5', mcp: { other: { type: 'local', command: ['a'] } } }), 'utf8');

      const installed = configureAgent(info, 'opencode', 'install', agentStatus(info, 'opencode', roots).version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      assert.equal(fs.existsSync(p.config + '.vlogcut-backup'), false);

      const doc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
      assert.equal(doc.mcp.vlogcut.type, 'local');
      assert.equal(doc.mcp.vlogcut.enabled, true);
      assert.deepEqual(doc.mcp.vlogcut.command, [info.command, ...info.args]);
      assert.equal(doc.mcp.vlogcut.environment.VLOGCUT_AGENT_SOURCE, 'opencode');

      doc.model = 'claude-sonnet';
      fs.writeFileSync(p.config, JSON.stringify(doc), 'utf8');

      const restored = configureAgent(info, 'opencode', 'restore', agentStatus(info, 'opencode', roots).version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      const finalDoc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
      assert.equal(finalDoc.model, 'claude-sonnet');
      assert.equal(finalDoc.mcp.vlogcut, undefined);
      assert.deepEqual(finalDoc.mcp.other.command, ['a']);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Generic custom JSON installer: mcpServers/servers/mcp, skill copy, source guard & restore', () => {
  const { home, info } = makeFixture();
  try {
    const customConfig = path.join(home, 'custom-agent', 'mcp.json');
    const customSkill = path.join(home, 'custom-agent', 'skills', 'vlogcut');
    fs.mkdirSync(path.dirname(customConfig), { recursive: true });
    const original = JSON.stringify({ mcpServers: { existing: { command: 'hello' } } }, null, 2);
    fs.writeFileSync(customConfig, original, 'utf8');

    // Attempt to spoof 'human' as agentSource must fall back to 'mcp-client'
    const res = configureGenericJson(info, 'install', {
      configPath: customConfig,
      serversKey: 'mcpServers',
      skillDir: customSkill,
      agentSource: 'human',
    });
    assert.equal(res.agentSource, 'mcp-client');
    assert.ok(fs.existsSync(path.join(customSkill, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(customSkill, 'shared', 'director-protocol.md')));
    const written = JSON.parse(fs.readFileSync(customConfig, 'utf8'));
    assert.equal(written.mcpServers.existing.command, 'hello');
    assert.equal(written.mcpServers.vlogcut.env.VLOGCUT_AGENT_SOURCE, 'mcp-client');

    assert.throws(
      () => configureGenericJson(info, 'install', { configPath: customConfig, serversKey: 'mcpServers' }),
      /拒绝覆盖/
    );

    configureGenericJson(info, 'restore', { configPath: customConfig, serversKey: 'mcpServers' });
    assert.equal(fs.readFileSync(customConfig, 'utf8'), original);
    assert.equal(fs.existsSync(path.join(customSkill, 'SKILL.md')), false);

    // OpenCode-style generic key ('mcp') on brand-new file
    const ocGeneric = path.join(home, 'custom-oc', 'config.json');
    configureGenericJson(info, 'install', {
      configPath: ocGeneric,
      serversKey: 'mcp',
      agentSource: 'cherry-studio',
    });
    const ocDoc = JSON.parse(fs.readFileSync(ocGeneric, 'utf8'));
    assert.equal(ocDoc.mcp.vlogcut.type, 'local');
    assert.equal(ocDoc.mcp.vlogcut.environment.VLOGCUT_AGENT_SOURCE, 'cherry-studio');
    configureGenericJson(info, 'restore', { configPath: ocGeneric, serversKey: 'mcp' });
    assert.equal(fs.existsSync(ocGeneric), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Human track lock blocks all newly supported mainstream and generic MCP agents', () => {
  const doc = createEmptyProject('lock-all-agents', '全Agent锁轨保护');
  doc.tracks.find((t) => t.id === 'track-main')!.locked = true;
  const aiActors = [
    'cursor',
    'windsurf',
    'claude-desktop',
    'gemini-cli',
    'vscode',
    'opencode',
    'trae',
    'qwen-code',
    'kimi-code',
    'codebuddy',
    'qoder',
    'iflow',
    'mcp-client',
    'custom-third-party-agent',
  ] as const;
  for (const actor of aiActors) {
    assert.equal(isAiActor(actor), true, `Expected ${actor} to be treated as AI actor`);
    assert.throws(() => updateTrack(doc, 'track-main', { locked: false }, actor as never));
    assert.throws(() =>
      addClip(doc, { type: 'video', trackId: 'track-main', src: 'assets/a.mp4', at: 0, inPoint: 0, outPoint: 2 }, actor as never)
    );
  }
  assert.equal(isAiActor('human'), false);
});

test('Integration info & diagnostics expose all 10 mainstream agents + generic templates & prompt', async () => {
  const { home } = makeFixture();
  const projectsDir = path.join(home, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const srv = await startStudioServer({ port: 0, projectsDir });
  try {
    const info = await fetch(`${srv.url}/api/integration-info`).then((r) => r.json());
    const diag = await fetch(`${srv.url}/api/system/agent-diagnostics`).then((r) => r.json());
    assert.equal(agentTargets.length, 16);
    for (const t of agentTargets) {
      assert.ok(info.agentConfigs[t], `Missing agentConfigs.${t}`);
      assert.ok(diag.agents[t], `Missing diagnostics.agents.${t}`);
    }
    assert.ok(info.genericMcpJson.includes('"mcpServers"'));
    assert.ok(info.genericVscodeMcpJson.includes('"servers"'));
    assert.ok(info.genericOpencodeMcpJson.includes('"local"'));
    assert.ok(info.genericToml.includes('[mcp_servers.vlogcut]'));
    assert.equal(info.genericEnv.VLOGCUT_AGENT_SOURCE, 'mcp-client');
    assert.match(info.genericSkillPrompt, /vlog_discover_tools/);
    assert.match(info.genericCliCommand, /--target generic/);
    const directDiag = getAgentDiagnostics(srv.port, projectsDir);
    assert.equal(Object.keys(directDiag.agents).length, 16);
    assert.ok(directDiag.agents.trae.label && directDiag.agents.trae.region === 'cn');
    assert.ok(!info.genericSkillPrompt.includes('{{AGENT_LABEL}}'));
    assert.ok(!info.genericSkillPrompt.includes('{{CONFIG_HINT}}'));
    assert.match(info.genericSkillPrompt, /通用 MCP Agent/);

    // Arbitrary third-party agent name works on live cursor; 'human' is sanitized to 'mcp-client'
    const cCustom = await fetch(`${srv.url}/api/projects/demo-vlog/ai-cursor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: 'cherry-studio', time: 1, label: 'editing' }),
    }).then((r) => r.json());
    assert.equal(cCustom.cursor.agent, 'cherry-studio');
    const cHuman = await fetch(`${srv.url}/api/projects/demo-vlog/ai-cursor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: 'human', time: 1, label: 'spoof' }),
    }).then((r) => r.json());
    assert.equal(cHuman.cursor.agent, 'mcp-client');
  } finally {
    await srv.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('6 domestic agents (trae/qwen-code/kimi-code/codebuddy/qoder/iflow): auto-detect CN/legacy variants, install & restore', () => {
  const { home, roots, info } = makeFixture();
  try {
    // 1. Trae CN default + international Trae auto-detection
    {
      const cnPath = path.join(roots.appData!, 'Trae CN', 'User', 'mcp.json');
      fs.mkdirSync(path.dirname(cnPath), { recursive: true });
      const orig = JSON.stringify({ mcpServers: { keep: { command: 'x' } } }, null, 2);
      fs.writeFileSync(cnPath, orig, 'utf8');
      const st = agentStatus(info, 'trae', roots);
      assert.equal(st.config, cnPath);
      assert.match(st.skill, /\.trae-cn[\\/]skills[\\/]vlogcut$/);
      const installed = configureAgent(info, 'trae', 'install', st.version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      const skillBody = fs.readFileSync(path.join(installed.skill, 'SKILL.md'), 'utf8');
      assert.ok(!skillBody.includes('{{AGENT_LABEL}}') && !skillBody.includes('{{CONFIG_HINT}}'));
      assert.match(skillBody, /VlogCut Beta 2 ·/);
      assert.equal(fs.existsSync(path.join(installed.skill, 'shared', 'SKILL.md')), false);
      assert.ok(fs.existsSync(path.join(installed.skill, 'shared', 'director-protocol.md')));
      const restored = configureAgent(info, 'trae', 'restore', installed.version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      assert.equal(fs.readFileSync(cnPath, 'utf8'), orig);

      // International Trae fallback when Trae CN does not exist
      fs.rmSync(path.join(roots.appData!, 'Trae CN'), { recursive: true, force: true });
      const intlDir = path.join(roots.appData!, 'Trae', 'User');
      fs.mkdirSync(intlDir, { recursive: true });
      const intlStatus = agentStatus(info, 'trae', roots);
      assert.equal(intlStatus.config, path.join(intlDir, 'mcp.json'));
      assert.match(intlStatus.skill, /\.trae[\\/]skills[\\/]vlogcut$/);
    }

    // 2. CodeBuddy (~/.codebuddy/.mcp.json with type: "stdio")
    {
      const p = agentStatus(info, 'codebuddy', roots);
      assert.match(p.config, /\.codebuddy[\\/]\.mcp\.json$/);
      fs.mkdirSync(path.dirname(p.config), { recursive: true });
      const orig = JSON.stringify({ mcpServers: { other: { type: 'stdio', command: 'cb' } } }, null, 2);
      fs.writeFileSync(p.config, orig, 'utf8');
      const installed = configureAgent(info, 'codebuddy', 'install', agentStatus(info, 'codebuddy', roots).version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      const doc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
      assert.equal(doc.mcpServers.vlogcut.type, 'stdio');
      assert.equal(doc.mcpServers.vlogcut.env.VLOGCUT_AGENT_SOURCE, 'codebuddy');
      const restored = configureAgent(info, 'codebuddy', 'restore', installed.version!, roots);
      assert.ok(!restored.configured && !restored.managed);
      assert.equal(fs.readFileSync(p.config, 'utf8'), orig);
    }

    // 3. Kimi Code (~/.kimi-code/mcp.json + legacy ~/.kimi fallback)
    {
      const legacyDir = path.join(home, '.kimi');
      fs.mkdirSync(legacyDir, { recursive: true });
      const stLegacy = agentStatus(info, 'kimi-code', roots);
      assert.equal(stLegacy.config, path.join(legacyDir, 'mcp.json'));
      const installed = configureAgent(info, 'kimi-code', 'install', stLegacy.version!, roots);
      assert.ok(installed.configured && installed.matches && installed.managed);
      configureAgent(info, 'kimi-code', 'restore', installed.version!, roots);
      assert.equal(fs.existsSync(stLegacy.config), false);
    }

    // 4. Surgical entry-only domestic settings.json agents: qwen-code, qoder (.qoder-cn fallback), iflow
    {
      fs.mkdirSync(path.join(home, '.qoder-cn'), { recursive: true });
      assert.match(agentStatus(info, 'qoder', roots).config, /\.qoder-cn[\\/]settings\.json$/);
      for (const target of ['qwen-code', 'qoder', 'iflow'] as const) {
        const p = agentStatus(info, target, roots);
        fs.mkdirSync(path.dirname(p.config), { recursive: true });
        fs.writeFileSync(p.config, JSON.stringify({ model: 'default', mcpServers: { pre: { command: 'k' } } }), 'utf8');
        const installed = configureAgent(info, target, 'install', agentStatus(info, target, roots).version!, roots);
        assert.ok(installed.configured && installed.matches && installed.managed);
        assert.equal(fs.existsSync(p.config + '.vlogcut-backup'), false);
        const doc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
        assert.equal(doc.mcpServers.vlogcut.env.VLOGCUT_AGENT_SOURCE, target);
        doc.model = 'updated';
        fs.writeFileSync(p.config, JSON.stringify(doc), 'utf8');
        const restored = configureAgent(info, target, 'restore', agentStatus(info, target, roots).version!, roots);
        assert.ok(!restored.configured && !restored.managed);
        const finalDoc = JSON.parse(fs.readFileSync(p.config, 'utf8'));
        assert.equal(finalDoc.model, 'updated');
        assert.equal(finalDoc.mcpServers.vlogcut, undefined);
        assert.equal(finalDoc.mcpServers.pre.command, 'k');
      }
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AGENT_REGISTRY is the single source of truth for agentTargets and isAgentTarget', () => {
  const expectedIds = AGENT_REGISTRY.map((d) => d.id);
  assert.equal(expectedIds.length, 16);
  assert.deepEqual([...agentTargets], expectedIds);
  assert.equal(new Set(agentTargets).size, agentTargets.length);
  for (const id of expectedIds) {
    assert.equal(isAgentTarget(id), true);
  }
  assert.equal(isAgentTarget('unknown-agent'), false);
  assert.equal(isAgentTarget('generic'), false);
  assert.equal(isAgentTarget(''), false);
});

test('Stale version guard (Codex stale.mjs): blocks priority-dir, skill-path and content drift without switching target', () => {
  const { home, roots, info } = makeFixture();
  try {
    for (const [target, from, to] of [
      ['trae', 'AppData/Roaming/Trae/User', 'AppData/Roaming/Trae CN/User'],
      ['kimi-code', '.kimi', '.kimi-code'],
    ] as const) {
      const priorDir = path.join(home, from);
      const priorityDir = path.join(home, to);
      fs.mkdirSync(priorDir, { recursive: true });
      const before = agentStatus(info, target, roots);
      assert.ok(before.config.startsWith(home + path.sep) && before.skill.startsWith(home + path.sep));
      assert.equal(before.config, path.join(priorDir, 'mcp.json'));

      // Priority directory appears after the user opened/confirmed the dialog
      fs.mkdirSync(priorityDir, { recursive: true });
      const after = agentStatus(info, target, roots);
      assert.equal(after.config, path.join(priorityDir, 'mcp.json'));
      assert.notEqual(before.version, after.version, `${target} version must change when target path changes`);

      assert.throws(
        () => configureAgent(info, target, 'install', before.version!, roots),
        /变化/
      );
      assert.equal(fs.existsSync(before.config), false, `${target} old config must not be written`);
      assert.equal(fs.existsSync(after.config), false, `${target} new priority config must not be written`);
    }

    // Skill path change alone (same config path & content) must invalidate version
    const traeCustomRoots: Roots = {
      ...roots,
      traeUserDir: path.join(home, 'custom-trae-user'),
      traeSkillDir: path.join(home, 'custom-trae-skill-a'),
    };
    fs.mkdirSync(traeCustomRoots.traeUserDir!, { recursive: true });
    const skillA = agentStatus(info, 'trae', traeCustomRoots);
    const skillBRoots: Roots = { ...traeCustomRoots, traeSkillDir: path.join(home, 'custom-trae-skill-b') };
    const skillB = agentStatus(info, 'trae', skillBRoots);
    assert.equal(skillA.config, skillB.config);
    assert.notEqual(skillA.version, skillB.version, 'version must bind resolved skill path');
    assert.throws(() => configureAgent(info, 'trae', 'install', skillA.version!, skillBRoots), /变化/);
    assert.equal(fs.existsSync(skillA.config), false);

    // Content change alone (same config/skill/receipt paths) must invalidate version
    fs.writeFileSync(skillA.config, JSON.stringify({ mcpServers: { keep: { command: 'x' } } }), 'utf8');
    assert.throws(() => configureAgent(info, 'trae', 'install', skillA.version!, traeCustomRoots), /变化/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Coexisting variants (Codex variants.mjs): keeps recovery entry and supports independent install/restore', () => {
  const { home, roots, info } = makeFixture();
  try {
    for (const [target, from, to, secondaryId, primaryId, configName] of [
      ['trae', 'AppData/Roaming/Trae/User', 'AppData/Roaming/Trae CN/User', 'intl', 'cn', 'mcp.json'],
      ['kimi-code', '.kimi', '.kimi-code', 'legacy', 'current', 'mcp.json'],
      ['qoder', '.qoder-cn', '.qoder', 'cn', 'global', 'settings.json'],
    ] as const) {
      const secondaryDir = path.join(home, from);
      const primaryDir = path.join(home, to);
      fs.mkdirSync(secondaryDir, { recursive: true });
      fs.writeFileSync(path.join(secondaryDir, configName), JSON.stringify({ mcpServers: { keep: { command: 'old' } } }), 'utf8');
      const initial = agentStatus(info, target, roots);
      assert.equal(initial.variant, secondaryId);
      const installed = configureAgent(info, target, 'install', initial.version!, roots);
      assert.equal(installed.managed, true);
      assert.equal(installed.config, path.join(secondaryDir, configName));

      // Higher-priority directory appears afterwards — recovery entry for installed variant must NOT be lost
      fs.mkdirSync(primaryDir, { recursive: true });
      const coexisting = agentStatus(info, target, roots);
      assert.equal(coexisting.managed, true, `${target} must preserve managed=true when priority dir appears`);
      assert.equal(coexisting.config, installed.config);
      assert.equal(coexisting.variant, secondaryId);
      assert.equal(coexisting.variants.length, 2);

      // Exact Codex variants.mjs flow: restore without explicit variantId restores the managed secondary dir
      const restoredAuto = configureAgent(info, target, 'restore', coexisting.version!, roots);
      assert.equal(restoredAuto.managed, false);
      assert.equal(fs.existsSync(path.join(primaryDir, configName)), false);
      const cleanedDoc = JSON.parse(fs.readFileSync(installed.config, 'utf8'));
      assert.equal(cleanedDoc.mcpServers.vlogcut, undefined);
      assert.equal(cleanedDoc.mcpServers.keep.command, 'old');

      // Dual-variant independent install & restore
      const s2 = agentStatus(info, target, roots).variants.find((v) => v.id === secondaryId)!;
      const p2 = agentStatus(info, target, roots).variants.find((v) => v.id === primaryId)!;
      configureAgent(info, target, 'install', s2.version!, roots, secondaryId);
      const both = configureAgent(info, target, 'install', p2.version!, roots, primaryId);
      const secAfter = both.variants.find((v) => v.id === secondaryId)!;
      const priAfter = both.variants.find((v) => v.id === primaryId)!;
      assert.equal(secAfter.managed, true);
      assert.equal(priAfter.managed, true);

      // Restore secondary variant explicitly; primary variant must remain untouched
      const afterSecRestore = configureAgent(info, target, 'restore', secAfter.version!, roots, secondaryId);
      assert.equal(afterSecRestore.variants.find((v) => v.id === secondaryId)!.managed, false);
      assert.equal(afterSecRestore.variants.find((v) => v.id === primaryId)!.managed, true);

      // Restore primary variant cleanly
      const priFinal = afterSecRestore.variants.find((v) => v.id === primaryId)!;
      const afterAllRestore = configureAgent(info, target, 'restore', priFinal.version!, roots, primaryId);
      assert.equal(afterAllRestore.variants.every((v) => !v.managed), true);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('HTTP setup-agents (Codex ui-change.mjs): rejects mid-confirm path drift, bad variant and missing confirm header', async () => {
  const envKeys = [
    'USERPROFILE',
    'HOME',
    'APPDATA',
    'XDG_CONFIG_HOME',
    'CODEX_HOME',
    'DSH_HOME',
    'CLAUDE_CONFIG_DIR',
    'CURSOR_HOME',
    'WINDSURF_HOME',
    'CLAUDE_DESKTOP_DIR',
    'GEMINI_HOME',
    'VSCODE_USER_DIR',
    'OPENCODE_HOME',
    'TRAE_USER_DIR',
    'QWEN_HOME',
    'KIMI_CODE_HOME',
    'CODEBUDDY_HOME',
    'QODER_HOME',
    'IFLOW_HOME',
  ] as const;
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-ui-drift-'));
  for (const k of envKeys) delete process.env[k];
  Object.assign(process.env, {
    USERPROFILE: home,
    HOME: home,
    APPDATA: path.join(home, 'roam'),
    XDG_CONFIG_HOME: path.join(home, 'xdg'),
  });
  const projectsDir = path.join(home, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const srv = await startStudioServer({ port: 0, projectsDir });
  try {
    assert.equal(os.homedir(), home);

    // Missing confirmation header must be rejected with 403
    const denied = await fetch(`${srv.url}/api/system/setup-agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url },
      body: JSON.stringify({ action: 'install', target: 'trae', version: 'bad' }),
    });
    assert.equal(denied.status, 403);

    // Invalid variant ID must be rejected with 409
    const badVariant = await fetch(`${srv.url}/api/system/setup-agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url, 'X-Vlogcut-Confirm': 'studio' },
      body: JSON.stringify({ action: 'install', target: 'trae', version: 'bad', variant: '../evil' }),
    });
    assert.equal(badVariant.status, 409);

    // Mid-confirm priority-dir creation for both trae & kimi-code must return 409 and write neither path
    for (const [target, from, to] of [
      ['trae', 'roam/Trae/User', 'roam/Trae CN/User'],
      ['kimi-code', '.kimi', '.kimi-code'],
    ] as const) {
      const prior = path.join(home, from);
      const newer = path.join(home, to);
      fs.mkdirSync(prior, { recursive: true });
      const diag = await fetch(`${srv.url}/api/system/agent-diagnostics`).then((r) => r.json());
      const state = diag.agents[target];
      assert.ok(state.config.startsWith(home + path.sep));
      assert.equal(state.config, path.join(prior, 'mcp.json'));

      fs.mkdirSync(newer, { recursive: true });
      const res = await fetch(`${srv.url}/api/system/setup-agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.url, 'X-Vlogcut-Confirm': 'studio' },
        body: JSON.stringify({ action: 'install', target, version: state.version }),
      });
      const body = await res.json();
      assert.equal(res.status, 409);
      assert.match(String(body.error), /变化/);
      assert.equal(fs.existsSync(path.join(prior, 'mcp.json')), false);
      assert.equal(fs.existsSync(path.join(newer, 'mcp.json')), false);
    }
  } finally {
    await srv.close();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
});
