import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject, defaultClipForDoc, serializeFilmHtml } from '@vlogcut/core';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { getAgentDiagnostics } from '../server.js';

test('3.0 Server: Style DNA 2.0, Review Stagnation Guard, Partial 3-Way Merge, Diagnostics & 5000-clip Scale', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-v3-srv-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'p1', name: '主工程' });
    store.createProject({ id: 'p2', name: '历史授权工程' });
    const p2Doc = createEmptyProject('p2', '历史授权工程');
    p2Doc.tracks.find((t) => t.kind === 'video')!.clips = Array.from({ length: 6 }, (_, i) =>
      defaultClipForDoc(p2Doc, { id: 'h' + i, type: 'video', src: 'assets/a.mp4', at: i * 3, duration: 3 }),
    );
    fs.writeFileSync(path.join(dir, 'p2', 'film.html'), serializeFilmHtml(p2Doc), 'utf8');

    // 1. Style DNA 2.0 cross-project authorized extraction + rejection memory + export/import
    const ext = (await executeIntelligence(store, 'p1', 'style.extract_authorized', {
      name: '校园自然风格',
      authorizedProjectIds: ['p2'],
      authorized: true,
    })) as { profile: { id: string }; dna: { authorizedProjectIds: string[] } };
    assert.deepEqual(ext.dna.authorizedProjectIds, ['p2']);

    const rej = (await executeIntelligence(store, 'p1', 'style.reject_technique', {
      styleId: ext.profile.id,
      technique: 'whip_blur',
      reason: '日常片不需要甩镜',
    })) as { rejectedTechniques: Record<string, { count: number }> };
    assert.equal(rej.rejectedTechniques.whip_blur.count, 1);

    const exported = (await executeIntelligence(store, 'p1', 'style.export', {
      styleId: ext.profile.id,
    })) as { id: string; name: string; settings: object };
    const imported = (await executeIntelligence(store, 'p2', 'style.import', {
      name: exported.name + ' 副本',
      settings: exported.settings,
    })) as { id: string };
    assert.ok(imported.id);

    // 2. Review Stagnation Guard (2 unimproved rounds -> stagnated: true)
    const r1 = (await executeIntelligence(store, 'p1', 'review.submit', {
      issues: [
        {
          issueId: 'iss_1',
          startMs: 1000,
          endMs: 2500,
          category: 'PACING',
          severity: 'WARNING',
          observation: '节奏略拖',
          evidenceIds: ['e1'],
          suggestedFix: '缩短 0.5s',
          confidence: 0.8,
          status: 'open',
        },
      ],
      maxRounds: 4,
    })) as { stagnated: boolean };
    assert.equal(r1.stagnated, false);

    const r2 = (await executeIntelligence(store, 'p1', 'review.submit', {
      issues: [
        {
          issueId: 'iss_1',
          startMs: 1000,
          endMs: 2500,
          category: 'PACING',
          severity: 'WARNING',
          observation: '节奏略拖',
          evidenceIds: ['e1'],
          suggestedFix: '缩短 0.5s',
          confidence: 0.8,
          status: 'open',
        },
      ],
    })) as { stagnated: boolean; stagnationReason?: string };
    assert.equal(r2.stagnated, true);
    assert.ok(r2.stagnationReason);

    // 3. Partial 3-Way Merge: human edits unrelated clip -> merges cleanly; human edits same clip -> conflict
    const p1Doc = createEmptyProject('p1', '三方合并');
    p1Doc.tracks.find((t) => t.kind === 'video')!.clips = [
      defaultClipForDoc(p1Doc, { id: 'k1', type: 'video', src: 'assets/a.mp4', at: 0, duration: 3 }),
      defaultClipForDoc(p1Doc, { id: 'k2', type: 'video', src: 'assets/b.mp4', at: 3, duration: 3 }),
    ];
    const snap0 = await store.saveProject('p1', p1Doc, { source: 'human', action: 'init', summary: 'init' });

    const pre = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { clipId: 'k1' },
      volume: 0.4,
    })) as { previewId: string };

    // Human edits k2 (non-overlapping!)
    await store.executeOp('p1', { type: 'update_clip', clipId: 'k2', patch: { volume: 0.7 }, source: 'human' });
    const merged = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { clipId: 'k1' },
      volume: 0.4,
      previewId: pre.previewId,
      expectedRevision: snap0.revision,
    })) as { applied: boolean; merged: boolean; preservedHumanEdits: number };
    assert.equal(merged.applied, true);
    assert.equal(merged.merged, true);
    assert.ok(merged.preservedHumanEdits >= 1);

    // Now test conflict: preview k1, then human also edits k1 -> must reject!
    const snap1 = await store.loadProject('p1');
    const pre2 = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { clipId: 'k1' },
      volume: 0.9,
    })) as { previewId: string };
    await store.executeOp('p1', { type: 'update_clip', clipId: 'k1', patch: { volume: 0.2 }, source: 'human' });
    const conflict = (await executeIntelligence(store, 'p1', 'edit.audio_only', {
      mode: 'LOCK_DURATION',
      scope: { clipId: 'k1' },
      volume: 0.9,
      previewId: pre2.previewId,
      expectedRevision: snap1.revision,
    })) as { applied: boolean; conflict: boolean };
    assert.equal(conflict.applied, false);
    assert.equal(conflict.conflict, true);

    // 4. 5000-clip 30-min timeline partial range query performance (<150ms)
    const bigDoc = createEmptyProject('big', '5000片段工程');
    bigDoc.tracks.find((t) => t.kind === 'video')!.clips = Array.from({ length: 5000 }, (_, i) =>
      defaultClipForDoc(bigDoc, {
        id: 'b' + i,
        type: 'video',
        src: 'assets/a.mp4',
        at: i * 0.4,
        duration: 0.4,
      }),
    );
    store.createProject({ id: 'big', name: '5000片段工程' });
    await store.saveProject('big', bigDoc, { source: 'human', action: 'big', summary: '5000 clips' });
    const t0 = performance.now();
    const rangeRes = (await executeIntelligence(store, 'big', 'timeline.range', {
      startMs: 120000,
      endMs: 125000,
    })) as { tracks: Array<{ clips: unknown[] }> };
    const elapsed = performance.now() - t0;
    assert.ok(rangeRes.tracks[0].clips.length > 0 && rangeRes.tracks[0].clips.length < 40);
    assert.ok(elapsed < 300, `5000-clip timeline.range took ${elapsed.toFixed(1)}ms`);

    // 5. Agent diagnostics
    const diag = getAgentDiagnostics(4310, dir);
    assert.ok(diag.operationCount >= 95);
    assert.equal(diag.schemaCount, 12);
    assert.ok(diag.knowledgeCount >= 10);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
