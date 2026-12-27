import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { getIntegrationInfo, startStudioServer } from '../server.js';
import { configureAgent } from '../agent-setup.js';

test('UX bugfix regressions: Origin, path safety, JSON errors, phantom dirs, adjustment ID, annotation source, filmstrip key, Range, film-html revision, project ID, restore without templates', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-ux-reg-'));
  const projectsDir = path.join(root, 'projects');
  const outsideDir = path.join(root, 'outside');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope', 'utf8');

  const srv = await startStudioServer({ port: 0, projectsDir });
  const baseUrl = `http://127.0.0.1:${srv.port}`;
  const localhostOrigin = `http://localhost:${srv.port}`;
  const loopbackOrigin = `http://127.0.0.1:${srv.port}`;
  const store = srv.store;

  try {
    // 1. createProject sanitizes id so doc.id === folderName
    const dotDoc = store.createProject({ id: 'foo.bar', name: 'Dot Project' });
    assert.equal(dotDoc.id, path.basename(store.getProjectDir(dotDoc.id)));
    assert.ok(!dotDoc.id.includes('.'), `Expected sanitized id without dots, got ${dotDoc.id}`);

    // 2. Origin checks accept both 127.0.0.1 and localhost, reject foreign origin
    for (const origin of [localhostOrigin, loopbackOrigin]) {
      const probeRes = await fetch(`${baseUrl}/api/system/setup-agents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          'x-vlogcut-confirm': 'studio',
        },
        body: JSON.stringify({ action: 'probe' }),
      });
      assert.equal(probeRes.status, 200, `Expected 200 for probe with origin ${origin}`);

      const approveRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/review/human-approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          'x-vlogcut-confirm': 'studio',
        },
        body: JSON.stringify({ planId: 'plan_missing' }),
      });
      assert.notEqual(approveRes.status, 403, `Did not expect 403 for human-approve with origin ${origin}`);
    }

    const evilProbe = await fetch(`${baseUrl}/api/system/setup-agents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'x-vlogcut-confirm': 'studio',
      },
      body: JSON.stringify({ action: 'probe' }),
    });
    assert.equal(evilProbe.status, 403);

    const evilApprove = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/review/human-approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'x-vlogcut-confirm': 'studio',
      },
      body: JSON.stringify({ planId: 'plan_missing' }),
    });
    assert.equal(evilApprove.status, 403);

    // 3. Non-existent project ID routes must NOT create phantom directories
    const ghostId = 'nonexistent-ghost-proj';
    const ghostDir = path.join(projectsDir, ghostId);
    assert.equal((await fetch(`${baseUrl}/api/projects/${ghostId}/annotations`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/projects/${ghostId}/shotbook`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/projects/${ghostId}/qa-reviews`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/projects/${ghostId}/media/generate-demo`, { method: 'POST' })).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/projects/${ghostId}/media/import-local`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath: path.join(outsideDir, 'secret.txt') }),
        })
      ).status,
      404,
    );
    assert.equal(fs.existsSync(ghostDir), false, 'Phantom project directory should not be created');

    // 4. resolveSafeProjectFile: reject NTFS ADS, reject junction/symlink escape, allow ..clip.mp4
    assert.throws(
      () => store.resolveSafeProjectFile(dotDoc.id, 'assets/foo:bar'),
      /alternate data stream|Forbidden/i,
    );
    const validDoubleDot = store.resolveSafeProjectFile(dotDoc.id, 'assets/..clip.mp4');
    assert.ok(validDoubleDot.endsWith(path.join('assets', '..clip.mp4')));

    const linkPath = path.join(store.getProjectDir(dotDoc.id), 'assets', 'escape-link');
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    let linkCreated = false;
    try {
      fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
      linkCreated = true;
    } catch {
      linkCreated = false;
    }
    if (linkCreated) {
      assert.throws(
        () => store.resolveSafeProjectFile(dotDoc.id, 'assets/escape-link/secret.txt'),
        /symlink|Forbidden/i,
      );
      assert.throws(
        () => store.resolveSafeProjectFile(dotDoc.id, 'assets/escape-link/new-child.txt'),
        /symlink|Forbidden/i,
      );
      fs.unlinkSync(linkPath);
    }

    // 5. Express error middleware returns JSON for invalid LUT upload & malformed JSON
    const fd = new FormData();
    fd.append('files', new Blob(['not a cube'], { type: 'text/plain' }), 'bad.txt');
    const badLut = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/luts/upload`, {
      method: 'POST',
      body: fd,
    });
    assert.ok(badLut.status >= 400 && badLut.status < 500);
    assert.match(badLut.headers.get('content-type') || '', /application\/json/i);
    const badLutJson = (await badLut.json()) as { error?: string };
    assert.ok(badLutJson.error);

    const badJson = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/playhead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    assert.match(badJson.headers.get('content-type') || '', /application\/json/i);

    // 6. playhead rejects non-numeric cleanly with 400 JSON and handles valid/empty body
    const badPlayhead = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/playhead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time: 'abc' }),
    });
    assert.equal(badPlayhead.status, 400);
    const okPlayhead = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/playhead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time: 2.5 }),
    });
    assert.equal(okPlayhead.status, 200);
    assert.equal(((await okPlayhead.json()) as { time: number }).time, 2.5);

    // 7. add_clip for adjustment returns the newly created clip ID, not tracks[0].clips[0].id
    const seedRes = await store.executeOp(dotDoc.id, {
      type: 'add_clip',
      clipType: 'text',
      text: {
        content: 'seed',
        fontFamily: 'sans-serif',
        fontSize: 48,
        color: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: 2,
        bold: true,
        italic: false,
        align: 'center',
        letterSpacing: 0,
      },
      at: 0,
      duration: 2,
      trackId: 'track-text',
    });
    const seedClipId = (seedRes.extra as { clipIds?: string[] } | undefined)?.clipIds?.[0];
    assert.ok(seedClipId);
    const adjRes = await store.executeOp(dotDoc.id, {
      type: 'add_clip',
      clipType: 'adjustment',
      at: 0,
      duration: 2,
    });
    const adjClipId = (adjRes.extra as { clipIds?: string[] } | undefined)?.clipIds?.[0];
    assert.ok(adjClipId);
    assert.notEqual(adjClipId, seedClipId);
    const afterDoc = (await store.loadProject(dotDoc.id)).project;
    assert.ok(afterDoc.tracks.some((t) => t.clips.some((c) => c.id === adjClipId && c.type === 'adjustment')));

    // 8. updateAnnotation defaults source to 'human'
    const events: string[] = [];
    const onUpdated = (evt: { action?: string; source?: string }) => {
      if (evt.action === 'update_annotation' && evt.source) events.push(evt.source);
    };
    store.on('project:updated', onUpdated);
    try {
      const ann = await store.addAnnotation(dotDoc.id, { author: 'human', time: 1, note: 'check' });
      await store.updateAnnotation(dotDoc.id, ann.id, { status: 'resolved' });
      assert.deepEqual(events, ['human']);
    } finally {
      store.off('project:updated', onUpdated);
    }

    // 9. PUT /api/projects/:id/film-html enforces expectedRevision
    const snapBefore = await store.loadProject(dotDoc.id);
    const conflictRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/film-html`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filmHtml: snapBefore.filmHtml, expectedRevision: 'stale-rev-000' }),
    });
    assert.equal(conflictRes.status, 400);
    const conflictBody = (await conflictRes.json()) as { error?: string };
    assert.match(conflictBody.error || '', /已更新|重新加载|revision|版本|变化|冲突/i);

    // 10. Range handler: suffix range & oversized end clamped
    const rangeFile = path.join(store.getProjectDir(dotDoc.id), 'assets', 'range-test.txt');
    const payload = '0123456789abcdef';
    fs.writeFileSync(rangeFile, payload, 'utf8');
    const suffixRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/files/assets/range-test.txt`, {
      headers: { Range: 'bytes=-6' },
    });
    assert.equal(suffixRes.status, 206);
    assert.equal(suffixRes.headers.get('content-range'), `bytes ${payload.length - 6}-${payload.length - 1}/${payload.length}`);
    assert.equal(await suffixRes.text(), payload.slice(-6));

    const clampRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/files/assets/range-test.txt`, {
      headers: { Range: 'bytes=4-9999999' },
    });
    assert.equal(clampRes.status, 206);
    assert.equal(clampRes.headers.get('content-range'), `bytes 4-${payload.length - 1}/${payload.length}`);
    assert.equal(await clampRes.text(), payload.slice(4));

    // 11. Filmstrip cache key differs for same-length CJK filenames & URLs are encoded
    const projAssets = path.join(store.getProjectDir(dotDoc.id), 'assets');
    const cjkA = path.join(projAssets, '甲.mp4');
    const cjkB = path.join(projAssets, '乙.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:r=5:d=1',
      '-c:v', 'libx264', '-an', cjkA,
    ]);
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=5:d=1',
      '-c:v', 'libx264', '-an', cjkB,
    ]);
    const fsA = (await (
      await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/media/filmstrip?src=${encodeURIComponent('assets/甲.mp4')}&count=2`)
    ).json()) as { urls: string[] };
    const fsB = (await (
      await fetch(`${baseUrl}/api/projects/${encodeURIComponent(dotDoc.id)}/media/filmstrip?src=${encodeURIComponent('assets/乙.mp4')}&count=2`)
    ).json()) as { urls: string[] };
    assert.ok(fsA.urls.length >= 2 && fsB.urls.length >= 2);
    assert.notEqual(fsA.urls[0], fsB.urls[0], 'Same-length CJK filenames must not share filmstrip cache key');
    assert.match(fsA.urls[0], /\/files\/\.vlogcut\/cache\/filmstrip\/[a-f0-9]{24}\//);

    // 12. parseFilmHtml ignores non-object data-text-style (no String.prototype.bold leak)
    const { parseFilmHtml } = await import('@vlogcut/core');
    const badHtml = snapBefore.filmHtml.replace(/data-text-style='[^']*'/, 'data-text-style=\'"plain-text"\'');
    assert.notEqual(badHtml, snapBefore.filmHtml, 'Expected filmHtml to contain data-text-style');
    const parsedBad = parseFilmHtml(badHtml);
    const badTextClip = parsedBad.tracks.flatMap((t) => t.clips).find((c) => c.type === 'text');
    assert.equal(badTextClip?.text?.content, 'plain-text');
    assert.equal(typeof badTextClip?.text?.bold, 'boolean');

    // 13. agent-setup restore works even when template files are unavailable
    const fakeHome = path.join(root, 'fake-home');
    fs.mkdirSync(fakeHome, { recursive: true });
    const roots = {
      home: fakeHome,
      codexHome: path.join(fakeHome, '.codex'),
      dshHome: path.join(fakeHome, '.dsh'),
      claudeHome: path.join(fakeHome, '.claude'),
    };
    const realInfo = getIntegrationInfo(srv.port, projectsDir);
    const { agentStatus } = await import('../agent-setup.js');
    const beforeStatus = agentStatus(realInfo, 'codex', roots);
    assert.ok(beforeStatus.version);
    const installed = configureAgent(realInfo, 'codex', 'install', beforeStatus.version, roots);
    assert.equal(installed.configured, true);
    assert.ok(installed.version);
    const missingTemplateInfo = {
      ...realInfo,
      repoRoot: path.join(root, 'deleted-repo'),
      sharedSkillsSrc: path.join(root, 'deleted-skills'),
    };
    const restored = configureAgent(missingTemplateInfo, 'codex', 'restore', installed.version, roots);
    assert.equal(restored.configured, false);
    assert.equal(restored.managed, false);
  } finally {
    await srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
