import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { ensureDemoAssets, reviewProxy, getFfprobePath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { cloudAction, executeIntelligence } from '../intelligence/operations.js';
import { startIndex, readShots } from '../intelligence/library.js';
import { project } from '../intelligence/plans.js';

test('本地导演协议：原声代理、独立授权、设计稿、结构化计划、试看与一次返工', async () => {
  const old = { ...process.env },
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'director-flow-'));
  const store = new ProjectStore(root);
  store.createProject({ id: 'film', name: '本地审片' });
  const v = new Vault(store, 'film'),
    before = project(v).revision;
  const bodies: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    bodies.push(body);
    const rows = readShots(v),
      content =
        bodies.length === 1
          ? {
              treatment:
                '先用三秒缓推交代环境，保留现场脚步声。第二镜以声音提前衔接，走路中段加速，末尾慢拉留白，片头用小字渐显，统一清新色调。'.repeat(
                  3,
                ),
            }
          : {
              chapters: [{ id: 'one', name: '开场', shotIds: rows.map((s) => s.shotId) }],
              globalStyle: {
                motion: bodies.length === 2 ? 'slow_push' : 'slow_pull',
                titleStyle: 'minimal_fade',
                lookPreset: 'campus_fresh',
              },
              explanation: '保留录音，调整节奏',
            };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  });
  try {
    await ensureDemoAssets(v.project);
    await startIndex(v, 1, true);
    const rows = readShots(v);
    assert.ok(rows.length >= 2);
    const confirmed: Record<string, string> = {};
    for (const s of rows) {
      confirmed[s.shotId] = s.shotId;
      v.put('semantics/' + s.shotId, { description: '测试素材', uncertain: false });
    }
    v.put('semantic-index', confirmed);
    const output = path.join(root, 'proxy.mp4');
    const proxy = await reviewProxy(
      rows
        .slice(0, 2)
        .map((s, i) => ({
          file: v.source(s.sourcePath),
          id: s.assetId,
          hasAudio: i === 0,
          durationMs: 1500,
        })),
      output,
    );
    assert.equal(proxy.index[1].atMs, 1500);
    const probe = await runMedia(getFfprobePath(), [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,height,avg_frame_rate,duration',
      '-of',
      'json',
      output,
    ]);
    const [video, audio] = JSON.parse(probe.stdout.toString()).streams;
    assert.equal(video.height, 480);
    assert.equal(video.avg_frame_rate, '4/1');
    assert.equal(audio.codec_type, 'audio');
    assert.equal(+audio.duration, 3);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    Object.assign(process.env, {
      VLOGCUT_API_BASE: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
      VLOGCUT_API_CAPABILITIES: 'text,vision',
      VLOGCUT_API_MODEL: 'local-test',
      VLOGCUT_API_KEY: crypto.randomUUID(),
      VLOGCUT_CLOUD_ENABLED: '1',
    });
    const req = (await executeIntelligence(store, v.id, 'roughcut.plan', {
      brief: { topic: '校园', targetDurationSec: 4 },
      mode: 'cloud',
    })) as { taskId: string };
    const data = { taskId: req.taskId, kind: 'text' };
    const approvals = new Set<string>(),
      prefixes = new Set<string>();
    for (const status of ['awaiting-structure', 'awaiting-critique', 'draft']) {
      const q = (await cloudAction(v, 'quote', data)) as { approval: string; prefixSha256: string };
      approvals.add(q.approval);
      prefixes.add(q.prefixSha256);
      await assert.rejects(cloudAction(v, 'send', data));
      const result = (await cloudAction(v, 'send', { ...data, approval: q.approval })) as {
        status: string;
        file?: string;
      };
      assert.equal(result.status, status);
      if (status === 'awaiting-critique') assert.ok(fs.existsSync(v.source(result.file!)));
      assert.equal(project(v).revision, before);
    }
    assert.equal(bodies.length, 3);
    assert.equal(approvals.size, 3);
    assert.equal(prefixes.size, 1);
    assert.match(bodies[2], /data:image\/jpeg/);
  } finally {
    store.closeAllWatchers();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close();
    process.env = old;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
