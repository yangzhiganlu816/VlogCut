import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence, operations } from '../intelligence/operations.js';
import { startIndex, readShots } from '../intelligence/library.js';
import type { directBeats } from '../intelligence/direction.js';

test('剪法比较：同素材不同目标，尊重否决，不越权，不使用未确认或过期证据', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-direction-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'demo', name: '隔离工程' });
    const vault = new Vault(store, 'demo');
    const src = path.join(vault.project, 'assets', 'motion.mp4');
    const film = path.join(vault.project, 'film.html');
    const before = fs.readFileSync(film);
    fs.mkdirSync(path.dirname(src), { recursive: true });
    await runMedia(getFfmpegPath(), ['-f','lavfi','-i','testsrc2=s=320x240:r=15:d=3','-c:v','libx264',src]);
    await startIndex(vault, undefined, true);
    const shotId = readShots(vault)[0].shotId;
    const run = (op: string, args: unknown) => executeIntelligence(store, 'demo', op, args);
    const { evidenceId } = await run('evidence.motion', {
      shotId, mode: 'frame_sequence', startMs: 0, endMs: 1500, fps: 8,
    }) as { evidenceId: string };
    const beat = { aim: 'experience', observation: '合成测试图', evidenceIds: [evidenceId],
      feasible: ['demo','observe','diagram','speech','compare'] };
    const plan = (beats: unknown[], avoid: string[] = []) =>
      run('knowledge.direction', { beats, avoid }) as ReturnType<typeof directBeats>;
    assert.equal(operations.get('knowledge.direction')?.read, true);
    await assert.rejects(plan([beat]), /已确认/);
    // 仅模拟测试夹具中的 Agent 输入，不是人工观看证明。
    await run('evidence.ack', { acks: [{ evidenceId, verified: true, findings: '测试夹具模拟确认' }] });
    const result = await plan([beat, { ...beat, aim: 'reproduce' }, { ...beat, aim: 'reproduce' },
      { ...beat, aim: 'explain', relation: '前后长度差' }, { ...beat, feasible: ['speech','compare','diagram'] }]);
    assert.deepEqual(result.plan.map(b => b.pick), ['observe','demo','demo','diagram',null]);
    assert.match(result.plan[2].warning!, /合并/);
    assert.equal((await plan([beat], ['observe'])).plan[0].pick, 'demo');
    await assert.rejects(plan([{ ...beat, aim: 'unknown' }]));
    fs.appendFileSync(src, 'changed');
    await assert.rejects(plan([beat]), /替换/);
    assert.deepEqual(fs.readFileSync(film), before);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
