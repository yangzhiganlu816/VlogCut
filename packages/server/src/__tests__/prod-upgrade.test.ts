import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectStore } from '../project-store.js';
import { executeIntelligence, operations } from '../intelligence/operations.js';

test('Prod upgrade server: createProject initializes pre-populated directory in-place without -2 suffix', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-init-inplace-'));
  const store = new ProjectStore(root);
  try {
    const preDir = path.join(root, 'my-vlog', 'assets');
    fs.mkdirSync(preDir, { recursive: true });
    fs.writeFileSync(path.join(preDir, 'raw.txt'), 'keep-me', 'utf8');

    // loadProject before init should give clear actionable guidance
    await assert.rejects(() => store.loadProject('my-vlog'), /without film\.html/);

    // createProject must initialize in-place using id="my-vlog" and keep pre-existing assets
    const created = store.createProject({ id: 'my-vlog', name: 'My Vlog' });
    assert.equal(created.id, 'my-vlog');
    assert.equal(fs.readFileSync(path.join(preDir, 'raw.txt'), 'utf8'), 'keep-me');
    assert.ok(fs.existsSync(path.join(root, 'my-vlog', 'film.html')));

    const loaded = await store.loadProject('my-vlog');
    assert.equal(loaded.project.id, 'my-vlog');

    // Creating a second project with the same ID when film.html ALREADY exists must safely suffix -2
    const second = store.createProject({ id: 'my-vlog', name: 'My Vlog Copy' });
    assert.equal(second.id, 'my-vlog-2');
  } finally {
    store.closeAllWatchers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Prod upgrade server: template-based scene.create_editable, subtitle.import_srt & narration.prepare_script', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-ops-prod-'));
  const store = new ProjectStore(root);
  try {
    store.createProject({ id: 'demo-ops', name: 'Ops Upgrade' });
    const run = (opName: string, args: Record<string, unknown>) =>
      executeIntelligence(store, 'demo-ops', opName, args);

    assert.equal(operations.get('subtitle.import_srt')?.read, false);
    assert.equal(operations.get('narration.prepare_script')?.read, true);

    // 1. Official built-in templates via scene.create_editable (no raw HTML needed)
    const pipRes = (await run('scene.create_editable', {
      template: 'portrait-pip',
      title: '测试嘉宾',
      subtitle: '建筑摄影师',
      tag: 'SPEAKER',
      position: 'right',
      atSec: 1.5,
      durationSec: 4,
    })) as { scenePath: string; clipId: string; template: string; contract: { valid: boolean }; projectRevision: string };
    assert.equal(pipRes.template, 'portrait-pip');
    assert.equal(pipRes.contract.valid, true);
    assert.ok(fs.existsSync(path.join(root, 'demo-ops', pipRes.scenePath)));

    // Non-destructive override still works on template-created scene
    const ovRes = (await run('scene.update_overrides', {
      clipId: pipRes.clipId,
      expectedRevision: pipRes.projectRevision,
      overrides: [{ at: '#title', text: '无损改名嘉宾' }],
    })) as { overrides: Array<{ text?: string }> };
    assert.equal(ovRes.overrides[0]?.text, '无损改名嘉宾');

    for (const tpl of ['quote-card', 'three-col-spotlight', 'timeline-stepper'] as const) {
      const r = (await run('scene.create_editable', {
        template: tpl,
        title: `标题 ${tpl}`,
        subtitle: 'SUB',
        atSec: 6,
        durationSec: 3.5,
      })) as { contract: { valid: boolean }; addedToTimeline: boolean };
      assert.equal(r.contract.valid, true);
      assert.equal(r.addedToTimeline, true);
    }

    // 2. narration.prepare_script (read-only)
    const nar = (await run('narration.prepare_script', {
      lines: [{ id: 'l1', text: '山姆·奥特曼与GPT-5——一场关于算力与未来的长跑。' }],
    })) as { count: number; lines: Array<{ clauses: Array<{ spoken: string; pauseAfterSec: number }> }> };
    assert.equal(nar.count, 1);
    assert.equal(nar.lines[0]!.clauses.length, 2);
    assert.equal(nar.lines[0]!.clauses[0]!.spoken, '山姆奥特曼与 GPT 5');
    assert.equal(nar.lines[0]!.clauses[0]!.pauseAfterSec, 0.24);

    // 3. subtitle.import_srt (file + inline + replaceTrack)
    const srtRel = 'assets/test.srt';
    fs.writeFileSync(
      path.join(root, 'demo-ops', srtRel),
      '1\n00:00:00,500 --> 00:00:03,000\n第一段中文字幕。\n\n2\n00:00:03,200 --> 00:00:06,400\n第二段稍长一些的字幕用来验证导入。\n',
      'utf8',
    );
    const imp = (await run('subtitle.import_srt', {
      srtPath: srtRel,
      offsetSec: 0.5,
    })) as { importedCount: number; stylePresetId: string };
    assert.equal(imp.importedCount, 2);
    assert.equal(imp.stylePresetId, 'subtitle-pill-cn');

    const snap = await store.loadProject('demo-ops');
    const subs = snap.project.tracks.find((t) => t.kind === 'text')!.clips.filter((c) => c.type === 'subtitle');
    assert.equal(subs.length, 2);
    assert.equal(subs[0]!.at, 1.0);
    assert.equal(subs[0]!.text?.presetId, 'subtitle-pill-cn');

    // Replace existing subtitle track with inline SRT
    const imp2 = (await run('subtitle.import_srt', {
      srtContent: '1\n00:00:00,000 --> 00:00:02,000\n替换后的字幕\n',
      replaceTrack: true,
    })) as { importedCount: number };
    assert.equal(imp2.importedCount, 1);
    const snap2 = await store.loadProject('demo-ops');
    const subs2 = snap2.project.tracks.find((t) => t.kind === 'text')!.clips.filter((c) => c.type === 'subtitle');
    assert.equal(subs2.length, 1);
    assert.equal(subs2[0]!.text?.content, '替换后的字幕');
  } finally {
    store.closeAllWatchers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
