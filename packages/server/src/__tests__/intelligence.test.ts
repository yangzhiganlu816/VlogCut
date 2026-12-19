import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import {
  cancelCloud,
  quote,
  runCloud,
  probeProvider,
  usage,
  provider,
  type CloudInput,
} from '../intelligence/provider.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { execBinary, getFfmpegPath } from '@vlogcut/media';

test('本地 HTTP Provider：请求确认、并发预留、超时取消、重试、实际 usage、幂等与隐私', async () => {
  const env = { ...process.env };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-provider-'));
  const store = new ProjectStore(root);
  store.createProject({ id: 'mock', name: '模拟协议' });
  const v = new Vault(store, 'mock');
  const secret = 'test-only-' + crypto.randomUUID();
  let calls = 0,
    retries = 0;
  const received: string[] = [];
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(401);
      res.end();
      return;
    }
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'mock' }] }));
      return;
    }
    calls++;
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(body);
    if (body.includes('delay')) await new Promise((r) => setTimeout(r, 320));
    if (body.includes('retry') && retries++ === 0) {
      res.writeHead(503);
      res.end();
      return;
    }
    if (body.includes('leak')) {
      res.end(secret);
      return;
    }
    if (req.url?.endsWith('transcriptions')) {
      res.end(JSON.stringify({ segments: [{ start: 0, end: 1, text: '测试' }] }));
      return;
    }
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 35, completion_tokens: 6, cost_usd: 0.002 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  try {
    Object.assign(process.env, {
      VLOGCUT_API_BASE: url,
      VLOGCUT_API_MODEL: 'mock',
      VLOGCUT_API_KEY: secret,
      VLOGCUT_CLOUD_ENABLED: '0',
      VLOGCUT_ASR_MODEL: 'asr',
      VLOGCUT_API_CAPABILITIES: 'text,vision,structuredOutput,audioTranscription',
      VLOGCUT_MAX_OUTPUT_TOKENS: '1000',
      VLOGCUT_TEXT_USD_PER_MILLION: '2',
      VLOGCUT_OUTPUT_USD_PER_MILLION: '10',
      VLOGCUT_CLOUD_RETRIES: '1',
      VLOGCUT_PROJECT_USD_LIMIT: '0.016',
      VLOGCUT_TASK_USD_LIMIT: '1',
      VLOGCUT_HARD_LIMIT: '1',
      VLOGCUT_CLOUD_TIMEOUT_MS: '2000',
    });
    const input: CloudInput = { kind: 'text', taskId: 'a', prompt: 'delay' };
    assert.throws(() => quote(input));
    assert.equal(calls, 0);
    process.env.VLOGCUT_CLOUD_ENABLED = '1';
    assert.deepEqual((await probeProvider()).available, ['mock']);
    assert.equal(provider().capabilities.video, false);
    const run = (i: CloudInput) => runCloud(v, i, quote(i).approval);
    await assert.rejects(runCloud(v, input, 'invalid'));
    assert.equal(calls, 0);
    const first = run(input);
    await new Promise((r) => setTimeout(r, 50));
    await assert.rejects(run({ ...input, taskId: 'b' }), /预算/);
    await first;
    assert.equal(calls, 1);
    await run(input);
    assert.equal(calls, 1);
    const ledger = usage(v);
    assert.equal(ledger.cacheHits, 1);
    assert.equal(ledger.inTokens, 35);
    assert.equal(ledger.usd, 0.002);
    assert.equal(ledger.recent[0].usage, 'actual');
    process.env.VLOGCUT_HARD_LIMIT = '0';
    await run({
      kind: 'vision',
      taskId: 'retry',
      prompt: 'retry',
      image: { bytes: Buffer.from('wire-format'), mime: 'image/jpeg', width: 1536, height: 1536 },
    });
    assert.equal(retries, 2);
    assert.ok(received.some((x) => x.includes('data:image/jpeg;base64,')));
    await run({
      kind: 'audioTranscription',
      taskId: 'asr',
      prompt: '术语',
      audio: { bytes: Buffer.from('RIFF'), minutes: 1 },
    });
    assert.ok(received.at(-1)?.includes('segment.wav'));
    await assert.rejects(run({ ...input, taskId: 'leak', prompt: 'leak' }), /无效/);
    process.env.VLOGCUT_CLOUD_TIMEOUT_MS = '25';
    await assert.rejects(run({ ...input, taskId: 'timeout' }), /超时/);
    process.env.VLOGCUT_CLOUD_TIMEOUT_MS = '2000';
    const stop = run({ ...input, taskId: 'cancel' });
    setTimeout(() => cancelCloud(v, 'cancel'), 35);
    await assert.rejects(stop, /取消/);
    assert.ok(
      !JSON.stringify(await executeIntelligence(store, 'mock', 'provider.status', {})).includes(secret),
    );
    const {smoke}=await import('../intelligence/provider.js');
    const before=calls;
    await assert.rejects(smoke(v,secret,false));await assert.rejects(smoke(v,'',true));assert.equal(calls,before);
    const responses=await smoke(v,secret,true);assert.equal(calls,before+2);assert.equal(responses.length,2);
    assert.equal(responses[0].input_tokens,35);assert.equal(responses[1].output_tokens,6);assert.equal(responses[1].cached_tokens,null);
    assert.equal(JSON.parse(received.at(-1)!).messages[0].content,JSON.parse(received.at(-2)!).messages[0].content);
    for (const f of fs.readdirSync(root, { recursive: true, withFileTypes: true }))
      if (f.isFile()) assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(secret));
  } finally {
    for (const key of Object.keys(process.env))
      if (key.startsWith('VLOGCUT_') && !(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    server.closeAllConnections();
    server.close();
    store.closeAllWatchers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('可复现视频：曝光、模糊、静止、静音、跨编码重复、缓存恢复与文稿事务', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tech-e2e-'));
  const store = new ProjectStore(root);
  store.createProject({ id: 'qa', name: '技术测试' });
  const v = new Vault(store, 'qa');
  const call = async (op: string, args: object = {}): Promise<any> =>
    executeIntelligence(store, 'qa', op, args);
  const video = async (name: string, src: string, audio?: string, crf = '16') => {
    const file = path.join(v.project, 'assets', name + '.mp4');
    const result = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      src,
      ...(audio ? ['-f', 'lavfi', '-i', audio] : []),
      '-t',
      '3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      crf,
      '-c:a',
      'aac',
      file,
    ]);
    assert.equal(result.code, 0, result.stderr);
  };
  try {
    const testSrc = 'testsrc2=size=320x180:rate=24:duration=3';
    await video('normal', testSrc, 'sine=frequency=440:duration=3');
    await video('recode', testSrc, undefined, '25');
    await video('blur', testSrc + ',gblur=sigma=13');
    await video('black', 'color=black:s=320x180:d=3', 'anullsrc=r=16000:cl=mono');
    await video('dark', 'color=0x101010:s=320x180:d=3');
    await video('bright', 'color=white:s=320x180:d=3');
    await video('freeze', 'smptebars=s=320x180:d=3');
    await video(
      'cuts',
      'color=black:s=320x180:d=1[a];color=white:s=320x180:d=1[b];color=black:s=320x180:d=1[c];[a][b][c]concat=n=3:v=1:a=0',
    );
    await call('library.index');
    await call('library.pause');
    for (let i = 0; i < 80 && (await call('library.status')).state === 'running'; i++)
      await new Promise((r) => setTimeout(r, 40));
    assert.equal((await call('library.status')).state, 'paused');
    const result = await call('library.resume', { wait: true });
    assert.equal(result.state, 'completed', JSON.stringify(result));
    const first = await call('shots.list', {
      limit: 100,
      fields: ['assetId', 'shotId', 'sourcePath', 'quality', 'audioFeatures', 'duplicateGroupId'],
    });
    const get = (name: string) => first.rows.find((x: any) => x.sourcePath === 'assets/' + name + '.mp4');
    assert.equal(get('black').quality.blackRatio, 1);
    assert.ok(get('dark').quality.under > 0.95);
    assert.equal(get('dark').quality.blackRatio, 0);
    assert.ok(get('bright').quality.over > 0.95);
    assert.ok(get('blur').quality.sharpness < get('normal').quality.sharpness * 0.45);
    assert.ok(get('freeze').quality.freezeRatio > 0.95);
    assert.equal(get('black').audioFeatures.state, 'silent');
    assert.equal(get('dark').audioFeatures.state, 'none');
    assert.equal(get('normal').audioFeatures.state, 'unclassified');
    assert.ok(get('normal').duplicateGroupId);
    assert.equal(get('normal').duplicateGroupId, get('recode').duplicateGroupId);
    assert.equal(first.rows.filter((s: any) => s.sourcePath.endsWith('cuts.mp4')).length, 3);
    const key = v.keys('shots')[0];
    fs.writeFileSync(v.file('shots/' + key), '{');
    const reused = await call('library.index', { wait: true });
    assert.equal(reused.analyzed, 0);
    assert.equal(reused.reused, 8);
    assert.ok((await call('shots.list')).total >= 10);
    await video('extra', 'color=red:s=320x180:d=3');
    const incremental = await call('library.index', { wait: true });
    assert.equal(incremental.analyzed, 1);
    assert.equal(incremental.reused, 8);
    console.log(
      'INDEX_DOD',
      JSON.stringify({
        first: result.elapsedMs,
        cache: reused.elapsedMs,
        incremental: incremental.elapsedMs,
        sharp: get('normal').quality.sharpness,
        blur: get('blur').quality.sharpness,
      }),
    );
    const assetId = get('normal').assetId;
    await call('transcript.import', { assetId, raw: 'WEBVTT\n\n00:00:00.500 --> 00:00:01.400\n嗯，重新来' });
    const r = await store.executeOp('qa', {
      type: 'add_clip',
      clipType: 'video',
      src: 'assets/normal.mp4',
      inPoint: 0,
      outPoint: 3,
    });
    const base = r.snapshot.revision;
    const line = (await call('transcript.search', { assetId })).rows[0];
    assert.ok(line.suggestions.length >= 1);
    const args = { assetId, segmentIds: [line.segmentId], action: 'cut', expectedRevision: base };
    const preview = await call('transcript.edit', args);
    assert.equal(preview.after, 2.1);
    assert.equal(store.getHistory('qa').revision, base);
    await call('transcript.edit', { ...args, previewId: preview.previewId });
    assert.equal((await store.undo('qa')).revision, base);
    const profile = await call('style.extract', { name: '测试', authorized: true });
    assert.equal(profile.metrics.median, 3);
    assert.equal(
      (await call('style.feedback', { styleId: profile.id, action: 'faster', accepted: true })).settings.rhythm,
      0.55,
    );
  } finally {
    store.closeAllWatchers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
import { compilePlan, brief, storyOrder, type EditPlan } from '@vlogcut/core/intelligence';
import { createEmptyProject, serializeFilmHtml } from '@vlogcut/core';
import { readShots } from '../intelligence/library.js';

test('真实长源文件：五档时长均可提交、复现、撤销，保护锁定轨道', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-long-'));
  const store = new ProjectStore(root);
  store.createProject({ id: 'long', name: '长镜头源' });
  const v = new Vault(store, 'long');
  try {
    const file = path.join(v.project, 'assets', 'source.mp4');
    // 31 分钟低帧率合成源，每 15 秒亮度交替，真实解码和切点检测，不用伪路径。
    const res = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      "testsrc2=s=128x72:r=2:d=1860,drawbox=x=0:y=0:w=100:h=72:c=white:t=fill:enable='lt(mod(t,30),15)'",
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      file,
    ]);
    assert.equal(res.code, 0, res.stderr);
    const job = await executeIntelligence(store, 'long', 'library.index', { wait: true, threshold: 0.24 });
    const shots = readShots(v);
    assert.ok(shots.length >= 120, JSON.stringify(job) + ' shots=' + shots.length);
    const lengths = [];
    for (const [genre, target] of [
      ['daily-lifestyle', 30],
      ['food-explore', 180],
      ['travel-documentary', 480],
      ['talking-head-knowledge', 900],
      ['study-desk-cozy', 1800],
    ] as const) {
      const id = 'q' + target;
      store.createProject({
        id,
        name: genre,
        width: target === 30 ? 1080 : 1920,
        height: target === 30 ? 1920 : 1080,
      });
      const vv = new Vault(store, id);
      fs.copyFileSync(file, path.join(vv.project, 'assets', 'source.mp4'));
      const act = async (op: string, args: object = {}): Promise<any> =>
        executeIntelligence(store, id, op, args);
      await act('library.index', { threshold: 0.24, wait: true });
      const current = await store.loadProject(id);
      current.project.tracks[0].locked = true;
      const locked = await store.saveProject(id, current.project);
      const historyCount = store.getHistory(id).versions.length;
      const first = readShots(vv)[0];
      await act('shots.protect', { shotId: first.shotId, protected: true });
      const result = await act('roughcut.plan', {
        mode: 'technical',
        multiple: true,
        brief: { topic: genre, genre, targetDurationSec: target, deduplicate: false },
      });
      assert.equal(result.plans.length, 3);
      const planId = result.plans[0].planId;
      const preview = await act('roughcut.preview', { planId, limit: 200 });
      const again = await act('roughcut.compile', { planId });
      assert.equal(preview.previewId, again.previewId);
      assert.ok(Math.abs(preview.durationMs - target * 1000) <= target * 30);
      assert.ok(preview.rows.some((r: any) => r.shotId === first.shotId));
      const args = { planId, previewId: preview.previewId, expectedRevision: locked.revision };
      await act('roughcut.apply', args);
      const snap = await store.loadProject(id);
      const main = snap.project.tracks.find((t) => t.id.endsWith('A-Roll'))!;
      let cursor = 0;
      for (const c of main.clips) {
        assert.equal(Math.round(c.at * 1000), cursor);
        cursor += Math.round(c.duration * 1000);
        assert.ok(c.inPoint >= 0 && c.outPoint <= 1860 && fs.existsSync(vv.source(c.src!)));
      }
      assert.equal(cursor, preview.durationMs);
      lengths.push([genre, cursor, main.clips.length]);
      assert.deepEqual(
        snap.project.tracks.find((t) => t.id === locked.project.tracks[0].id),
        locked.project.tracks[0],
      );
      assert.ok((await act('roughcut.apply', args)).duplicate);
      assert.equal(store.getHistory(id).versions.length, historyCount + 1);
      assert.equal((await store.undo(id)).revision, locked.revision);
    }
    console.log('LONG_PROJECTS', JSON.stringify(lengths));
  } finally {
    store.closeAllWatchers();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
