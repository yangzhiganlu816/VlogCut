import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject, defaultClipForDoc } from '@vlogcut/core';
import { getFfmpegPath, renderProjectToMp4, runMedia } from '@vlogcut/media';
import { ProjectStore } from '../project-store.js';
import { Vault } from '../intelligence/vault.js';
import { executeIntelligence } from '../intelligence/operations.js';
import { startIndex, readShots } from '../intelligence/library.js';
import { prepareReview, inspectReviewFrame, inspectReviewAudio } from '../intelligence/review.js';

const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const allDims = [
  'hook_strength',
  'template_cliche',
  'visual_repetition',
  'mobile_readability',
  'motion_info_value',
  'meaningless_transition',
  'rhythm_mechanical',
  'sound_naturalness',
  'intent_alignment',
] as const;

test('Beta 2 QA 返工反例集：审片绑定、静音源帧拒过、假plan拒过、源变化失效、盲评自报拒验', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-b2-qa-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'probe', name: '独立验收反例工程' });
    const v = new Vault(store, 'probe');
    const run = (op: string, args: unknown) => executeIntelligence(store, 'probe', op, args);
    fs.mkdirSync(path.join(v.project, 'assets'), { recursive: true });
    const silentFile = path.join(v.project, 'assets', 'silent.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=3',
      '-c:v', 'libx264', '-an', silentFile,
    ]);
    await startIndex(v, undefined, true);
    const shotId = readShots(v)[0].shotId;
    const { evidenceId: srcEv } = (await run('evidence.motion', {
      shotId,
      mode: 'frame_sequence',
      startMs: 0,
      endMs: 1500,
      fps: 8,
    })) as { evidenceId: string };

    const makeChecks = (visId: string, audId = visId) =>
      allDims.map((dimension) => ({
        dimension,
        verdict: 'pass' as const,
        observation: 'QA regression check',
        evidenceIds: [dimension === 'sound_naturalness' ? audId : visId],
      }));

    // 1. beforeAck 必须抛错
    await assert.rejects(
      run('review.aesthetic', {
        checks: makeChecks(srcEv),
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
        visualEvidenceInspected: true,
        audioEvidenceInspected: true,
      }),
      /未确认|不属于|不存在/,
    );

    // 2. confirm source evidence -> 无预演静音源帧仍必须被拦截（不能 passed: true！）
    await run('evidence.ack', { acks: [{ evidenceId: srcEv, verified: true, findings: 'source fixture' }] });
    const noPrev = (await run('review.aesthetic', {
      checks: makeChecks(srcEv),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { passed: boolean; honestyLabel: string; blockedReasons: string[] };
    assert.equal(noPrev.passed, false);
    assert.equal(noPrev.honestyLabel, 'unverified_blocked');
    assert.ok(noPrev.blockedReasons.length >= 1);

    // 3. 不存在的 planId 必须拒写/抛错
    await assert.rejects(
      run('review.aesthetic', {
        planId: 'plan_missing',
        checks: makeChecks(srcEv),
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
        visualEvidenceInspected: true,
        audioEvidenceInspected: true,
      }),
      /未找到草稿|不存在|plan/i,
    );

    // 4. 在真实时间轴放上有声片段并 prepareReview -> 禁止拿源证据冒充渲染证据；禁止拿视觉证据过 sound_naturalness
    const voicedFile = path.join(v.project, 'assets', 'voiced.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', voicedFile,
    ]);
    await startIndex(v, undefined, true);
    let doc = createEmptyProject('probe', '独立验收反例工程', 320, 240, 15);
    doc.tracks[1].clips.push(
      defaultClipForDoc(doc, { id: 'c_voiced', type: 'video', src: 'assets/voiced.mp4', at: 0, inPoint: 0, outPoint: 3, duration: 3 }),
    );
    await store.saveProject('probe', doc, { source: 'human', action: 'add_voiced', summary: 'voiced' });
    await prepareReview(v, {});
    const rf = await inspectReviewFrame(v, 1.0);
    const ra = await inspectReviewAudio(v, undefined);
    await run('evidence.ack', { acks: [{ evidenceId: rf.evidenceId, verified: true }, { evidenceId: ra.evidenceId, verified: true }] });

    // 源证据冒充渲染审片 -> 必须拦
    const fakeSrc = (await run('review.aesthetic', {
      checks: makeChecks(srcEv, ra.evidenceId),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { passed: boolean; blockedReasons: string[] };
    assert.equal(fakeSrc.passed, false);
    assert.ok(fakeSrc.blockedReasons.some((r) => r.includes('源素材证据') || r.includes('renderHash')));

    // 视觉证据冒充音频审片 -> 必须拦
    const visAsAudio = (await run('review.aesthetic', {
      checks: makeChecks(rf.evidenceId, rf.evidenceId),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { passed: boolean; blockedReasons: string[] };
    assert.equal(visAsAudio.passed, false);
    assert.ok(visAsAudio.blockedReasons.some((r) => r.includes('音频证据') || r.includes('听觉')));

    // 合法渲染证据（同 renderHash + 对应模态）-> 通过
    const legit = (await run('review.aesthetic', {
      checks: makeChecks(rf.evidenceId, ra.evidenceId),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { passed: boolean; honestyLabel: string; binding: { renderHash: string } };
    assert.equal(legit.passed, true);
    assert.equal(legit.honestyLabel, 'actual_multimodal_checked');
    assert.equal(legit.binding.renderHash, rf.renderHash);

    // 5. 源素材字节变化后，旧审片证据必须立即失效
    fs.appendFileSync(voicedFile, 'changed-bytes');
    const afterChange = (await run('review.aesthetic', {
      checks: makeChecks(rf.evidenceId, ra.evidenceId),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'qa' },
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { passed: boolean; blockedReasons: string[] };
    assert.equal(afterChange.passed, false);
    assert.ok(afterChange.blockedReasons.some((r) => r.includes('源素材已变化') || r.includes('失效')));

    // 6. review.rubric 自报 human_blind_review 不得返回真人已验证
    const selfDecl = (await run('review.rubric', {
      materialSelection: 9,
      narrativeStructure: 9,
      editingRhythm: 9,
      visualAesthetic: 9,
      shotContinuity: 9,
      soundDesign: 9,
      intentMatch: 9,
      technicalQuality: 9,
      evaluatorType: 'human_blind_review',
    })) as { isBlindHumanVerified: boolean; verificationTier: string; warning?: string };
    assert.equal(selfDecl.isBlindHumanVerified, false);
    assert.equal(selfDecl.verificationTier, 'self_declared_unverified');
    assert.ok(selfDecl.warning);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Beta 2 P0 预演一致性：HTML 场景 overrides 修改后 watch 必须重渲染新哈希，且同时间点与最终导出画面一致', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-b2-ov-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'ovsync', name: 'Overrides 预演一致性' });
    const v = new Vault(store, 'ovsync');
    const run = (op: string, args: unknown) => executeIntelligence(store, 'ovsync', op, args);

    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360">
<style>body{margin:0;background:#111317;color:#f5f5f5;display:flex;align-items:center;justify-content:center;height:360px;font-family:sans-serif;}#title{font-size:64px;}</style>
</head><body><h1 id="title">OLD</h1><script>window.film={frame(){}};</script></body></html>`;

    const sc = (await run('scene.create_editable', {
      scenePath: 'scenes/banner.html',
      htmlContent: html,
      atSec: 0,
      durationSec: 2,
      addToTimeline: true,
    })) as { clipId: string; projectRevision: string };

    // 预演版本 1（OLD）
    const p1 = await prepareReview(v, { generateSheet: false });
    const h1 = sha(v.source(p1.watchFile));

    // 修改 overrides 为明亮橙色大字 NEW -> 不修改原 HTML
    await run('scene.update_overrides', {
      clipId: sc.clipId,
      expectedRevision: sc.projectRevision,
      overrides: [{ at: '#title', text: 'NEW BANNER', style: { color: '#ff5500', 'background-color': '#ffffff', padding: '24px' } }],
    });

    // 预演版本 2（NEW）必须生成不同 watchFile / 不同哈希（绝不能命中旧缓存！）
    const p2 = await prepareReview(v, { generateSheet: false });
    const h2 = sha(v.source(p2.watchFile));
    assert.notEqual(h1, h2, 'Modifying scene overrides must invalidate watch cache and produce new MP4 hash');

    // 同时间点 1.0s 对比：预演 watch MP4 帧 vs 完整导出 MP4 帧
    const doc = (await store.loadProject('ovsync')).project;
    const finalOut = await renderProjectToMp4(v.project, doc, {
      outputPath: 'exports/final_sync.mp4',
      width: 640,
      height: 360,
      fps: 15,
      encoder: 'libx264',
    });
    const ff = getFfmpegPath();
    const rawRgb = async (mp4: string) => {
      const out = mp4 + '.raw';
      await runMedia(ff, ['-y', '-ss', '1.0', '-i', mp4, '-frames:v', '1', '-s', '64x36', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out]);
      return fs.readFileSync(out);
    };
    const oldBuf = await rawRgb(v.source(p1.watchFile));
    const watchNewBuf = await rawRgb(v.source(p2.watchFile));
    const exportNewBuf = await rawRgb(finalOut.outputPath);

    const mae = (a: Buffer, b: Buffer) => {
      let sum = 0;
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
      return sum / Math.max(1, n);
    };
    const diffOldVsWatch = mae(oldBuf, watchNewBuf);
    const diffWatchVsExport = mae(watchNewBuf, exportNewBuf);
    console.log(`[ovsync] mae(old, watchNew)=${diffOldVsWatch.toFixed(2)}, mae(watchNew, exportNew)=${diffWatchVsExport.toFixed(2)}`);
    assert.ok(diffOldVsWatch > 5, `watchNew must visually differ from old preview (mae=${diffOldVsWatch.toFixed(2)})`);
    assert.ok(diffWatchVsExport < 5, `watchNew must match final export at t=1.0s (mae=${diffWatchVsExport.toFixed(2)})`);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Beta 2 FIX2 回归集：依赖指纹（HTML/子资源/LUT）失效、时间范围越界与单帧覆盖拦截、有音轨禁N/A与伪造multimodal拦截', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-b2-fix2-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'fix2', name: 'FIX2 审片门禁回归' });
    const v = new Vault(store, 'fix2');
    const run = (op: string, args: unknown) => executeIntelligence(store, 'fix2', op, args);

    fs.mkdirSync(path.join(v.project, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(v.project, 'scenes'), { recursive: true });
    fs.mkdirSync(path.join(v.project, 'luts'), { recursive: true });

    const voicedFile = path.join(v.project, 'assets', 'voiced.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', voicedFile,
    ]);

    const bgPath = path.join(v.project, 'scenes', 'bg.png');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=32x32:d=0.1',
      '-frames:v', '1', bgPath,
    ]);
    const cssPath = path.join(v.project, 'scenes', 'style.css');
    const cssOrig = `body { background-image: url('./bg.png'); color: #fff; }`;
    fs.writeFileSync(cssPath, cssOrig, 'utf8');

    const lutPath = path.join(v.project, 'luts', 'look.cube');
    const lutOrig = `LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n`;
    fs.writeFileSync(lutPath, lutOrig, 'utf8');

    const htmlPath = path.join(v.project, 'scenes', 'banner.html');
    const htmlOrig = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=320, height=240"><link rel="stylesheet" href="./style.css"></head><body><h1 id="t">FIX2</h1><script>window.film={frame(){}};</script></body></html>`;
    fs.writeFileSync(htmlPath, htmlOrig, 'utf8');

    await startIndex(v, undefined, true);
    let doc = createEmptyProject('fix2', 'FIX2 审片门禁回归', 320, 240, 15);
    doc.tracks[1].clips.push(
      defaultClipForDoc(doc, {
        id: 'c_voiced',
        type: 'video',
        src: 'assets/voiced.mp4',
        at: 0,
        inPoint: 0,
        outPoint: 3,
        duration: 3,
        filter: { presetId: 'custom', brightness: 0, contrast: 1, saturation: 1, warmth: 0, lutPath: 'luts/look.cube', lutIntensity: 1 },
      }),
    );
    let overlayTrack = doc.tracks.find((t) => t.kind === 'overlay');
    if (!overlayTrack) {
      overlayTrack = { id: 'track-scenes', name: '动态场景', kind: 'overlay', clips: [] };
      doc.tracks.unshift(overlayTrack);
    }
    overlayTrack.clips.push(
      defaultClipForDoc(doc, {
        id: 'c_scene',
        type: 'scene',
        src: 'scenes/banner.html',
        at: 0,
        inPoint: 0,
        outPoint: 2,
        duration: 2,
      }),
    );
    await store.saveProject('fix2', doc, { source: 'human', action: 'setup_fix2', summary: 'setup' });

    await prepareReview(v, { generateSheet: false });
    const rf = await inspectReviewFrame(v, 1.0);
    const ra = await inspectReviewAudio(v, undefined);
    await run('evidence.ack', { acks: [{ evidenceId: rf.evidenceId, verified: true }, { evidenceId: ra.evidenceId, verified: true }] });

    const baseChecks = allDims.map((dimension) => ({
      dimension,
      verdict: 'pass' as const,
      observation: 'FIX2 check',
      evidenceIds: [dimension === 'sound_naturalness' ? ra.evidenceId : rf.evidenceId],
    }));
    const submit = (checks: unknown, audioEvidenceInspected = true) =>
      run('review.aesthetic', {
        checks,
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'fix2' },
        technicalDecodeOnly: false,
        visualEvidenceInspected: true,
        audioEvidenceInspected,
      }) as Promise<{ passed: boolean; honestyLabel: string; blockedReasons: string[]; binding: { targetContentHash: string; targetHasAudio: boolean } }>;

    // 基准合法调用必须通过
    const ok0 = await submit(baseChecks);
    assert.equal(ok0.passed, true);
    assert.equal(ok0.honestyLabel, 'actual_multimodal_checked');
    assert.ok(ok0.binding.targetContentHash);

    // 1a. 修改 HTML 源码但不重新 prepare -> 必须拒绝
    fs.writeFileSync(htmlPath, htmlOrig.replace('</head>', '<style>body{background:red !important}</style></head>'), 'utf8');
    const chHtml = await submit(baseChecks);
    assert.equal(chHtml.passed, false);
    assert.equal(chHtml.honestyLabel, 'unverified_blocked');
    assert.ok(chHtml.blockedReasons.some((r) => r.includes('依赖指纹') || r.includes('HTML')));
    fs.writeFileSync(htmlPath, htmlOrig, 'utf8');

    // 1b. 修改相对子资源 CSS -> 必须拒绝
    fs.writeFileSync(cssPath, cssOrig + '\n/* changed */', 'utf8');
    const chCss = await submit(baseChecks);
    assert.equal(chCss.passed, false);
    assert.equal(chCss.honestyLabel, 'unverified_blocked');
    fs.writeFileSync(cssPath, cssOrig, 'utf8');

    // 1c. 修改 CSS url() 引用的本地图片 -> 必须拒绝
    const bgOrig = fs.readFileSync(bgPath);
    fs.writeFileSync(bgPath, Buffer.concat([bgOrig, Buffer.from('x')]));
    const chBg = await submit(baseChecks);
    assert.equal(chBg.passed, false);
    assert.equal(chBg.honestyLabel, 'unverified_blocked');
    fs.writeFileSync(bgPath, bgOrig);

    // 1d. 修改 LUT -> 必须拒绝
    fs.writeFileSync(lutPath, lutOrig.replace('1 1 1', '0.9 0.9 0.9'), 'utf8');
    const chLut = await submit(baseChecks);
    assert.equal(chLut.passed, false);
    assert.equal(chLut.honestyLabel, 'unverified_blocked');
    fs.writeFileSync(lutPath, lutOrig, 'utf8');

    // 1e. 缺失 targetContentHash 的旧会话 -> 必须拒绝
    const sessKey = 'review-sessions/timeline';
    const savedSess = v.get<Record<string, unknown>>(sessKey, {});
    const origHash = savedSess.targetContentHash;
    v.put(sessKey, { ...savedSess, targetContentHash: undefined });
    const noHash = await submit(baseChecks);
    assert.equal(noHash.passed, false);
    assert.equal(noHash.honestyLabel, 'unverified_blocked');
    v.put(sessKey, { ...savedSess, targetContentHash: origHash });

    // 2a. 越界时间范围 75~77s（视频仅 3s）-> 必须拒绝
    const outside = await submit(baseChecks.map((c) => ({ ...c, startMs: 75000, endMs: 77000 })));
    assert.equal(outside.passed, false);
    assert.equal(outside.honestyLabel, 'unverified_blocked');
    assert.ok(outside.blockedReasons.some((r) => r.includes('超出当前视频时长')));

    // 2b. 单帧 (t=1.0s, ±0.5s) 声称覆盖整段 0~2900ms -> 必须拒绝
    const singleAsSpan = await submit(
      baseChecks.map((c) => (c.dimension === 'hook_strength' ? { ...c, startMs: 0, endMs: 2900 } : c)),
    );
    assert.equal(singleAsSpan.passed, false);
    assert.equal(singleAsSpan.honestyLabel, 'unverified_blocked');
    assert.ok(singleAsSpan.blockedReasons.some((r) => r.includes('未覆盖') || r.includes('单帧')));

    // 2c. 不存在的 clipId -> 必须拒绝
    const badClip = await submit(
      baseChecks.map((c) => (c.dimension === 'hook_strength' ? { ...c, clipId: 'clip_missing' } : c)),
    );
    assert.equal(badClip.passed, false);
    assert.equal(badClip.honestyLabel, 'unverified_blocked');

    // 2d. 声明区间与 clipId 无重叠 -> 必须拒绝
    const noOverlap = await submit(
      baseChecks.map((c) => (c.dimension === 'hook_strength' ? { ...c, clipId: 'c_scene', startMs: 2500, endMs: 2900 } : c)),
    );
    assert.equal(noOverlap.passed, false);
    assert.equal(noOverlap.honestyLabel, 'unverified_blocked');
    assert.ok(noOverlap.blockedReasons.some((r) => r.includes('无重叠')));

    // 3a. 存在有效音轨时，sound_naturalness=not_applicable 必须拒绝（禁止绕过 & 禁 actual_multimodal_checked）
    const audioNa = await submit(
      baseChecks.map((c) => (c.dimension === 'sound_naturalness' ? { ...c, verdict: 'not_applicable' as const, evidenceIds: [] } : c)),
      true,
    );
    assert.equal(audioNa.passed, false);
    assert.equal(audioNa.honestyLabel, 'unverified_blocked');
    assert.ok(audioNa.blockedReasons.some((r) => r.includes('存在有效音轨')));

    // 3b. audioEvidenceInspected=true 但没有有效听觉 pass 证据 -> 必须拒绝
    const audioClaimOnly = await submit(
      baseChecks.map((c) => (c.dimension === 'sound_naturalness' ? { ...c, verdict: 'unverified' as const, evidenceIds: [] } : c)),
      true,
    );
    assert.equal(audioClaimOnly.passed, false);
    assert.equal(audioClaimOnly.honestyLabel, 'unverified_blocked');

    // 3c. 纯无声工程即使声称 audioEvidenceInspected=true，也不得返回 actual_multimodal_checked
    store.createProject({ id: 'fix2_silent', name: 'FIX2 纯无声工程' });
    const vs = new Vault(store, 'fix2_silent');
    fs.mkdirSync(path.join(vs.project, 'assets'), { recursive: true });
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=15:d=2',
      '-c:v', 'libx264', '-an', path.join(vs.project, 'assets', 'nosound.mp4'),
    ]);
    await startIndex(vs, undefined, true);
    let sdoc = createEmptyProject('fix2_silent', 'FIX2 纯无声工程', 320, 240, 15);
    sdoc.tracks[1].clips.push(
      defaultClipForDoc(sdoc, { id: 'c_ns', type: 'video', src: 'assets/nosound.mp4', at: 0, inPoint: 0, outPoint: 2, duration: 2 }),
    );
    await store.saveProject('fix2_silent', sdoc, { source: 'human', action: 'setup_silent', summary: 'silent' });
    await prepareReview(vs, { generateSheet: false });
    const srf = await inspectReviewFrame(vs, 1.0);
    await executeIntelligence(store, 'fix2_silent', 'evidence.ack', { acks: [{ evidenceId: srf.evidenceId, verified: true }] });
    const silentRes = (await executeIntelligence(store, 'fix2_silent', 'review.aesthetic', {
      checks: allDims.map((dimension) => ({
        dimension,
        verdict: dimension === 'sound_naturalness' ? 'not_applicable' : 'pass',
        observation: 'silent check',
        evidenceIds: dimension === 'sound_naturalness' ? [] : [srf.evidenceId],
      })),
      subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'silent' },
      technicalDecodeOnly: false,
      visualEvidenceInspected: true,
      audioEvidenceInspected: true,
    })) as { honestyLabel: string; passed: boolean };
    assert.equal(silentRes.passed, true);
    assert.equal(silentRes.honestyLabel, 'visual_only_audio_unverified');
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Beta 2 FIX3 回归集：contact_sheet/full_frame 真实采样覆盖、四类证据区分、九宫格允许概览且不强制逐帧', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-b2-fix3-'));
  const store = new ProjectStore(dir);
  try {
    store.createProject({ id: 'fix3', name: 'FIX3 抽样证据覆盖回归' });
    const v = new Vault(store, 'fix3');
    const run = (op: string, args: unknown) => executeIntelligence(store, 'fix3', op, args);

    fs.mkdirSync(path.join(v.project, 'assets'), { recursive: true });
    const srcMp4 = path.join(v.project, 'assets', 'clip24.mp4');
    await runMedia(getFfmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=15:d=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=24',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', srcMp4,
    ]);
    await startIndex(v, undefined, true);
    let doc = createEmptyProject('fix3', 'FIX3 抽样证据覆盖回归', 320, 180, 15);
    doc.tracks[1].clips.push(
      defaultClipForDoc(doc, { id: 'c_24', type: 'video', src: 'assets/clip24.mp4', at: 0, inPoint: 0, outPoint: 24, duration: 24 }),
    );
    await store.saveProject('fix3', doc, { source: 'human', action: 'setup_fix3', summary: 'setup' });

    await prepareReview(v, { generateSheet: false });
    const cs = (await run('review.contact_sheet', { grid: 3 })) as { evidenceId: string; timestamps: Array<{ timeSec: number }> };
    const rf = await inspectReviewFrame(v, 1.0);
    const ra = await inspectReviewAudio(v, undefined);
    await run('evidence.ack', {
      acks: [
        { evidenceId: cs.evidenceId, verified: true },
        { evidenceId: rf.evidenceId, verified: true },
        { evidenceId: ra.evidenceId, verified: true },
      ],
    });
    assert.equal(cs.timestamps.length, 9);

    const submit = (override: (dim: string) => Record<string, unknown>) =>
      run('review.aesthetic', {
        checks: allDims.map((dimension) => ({
          dimension,
          verdict: 'pass' as const,
          observation: 'FIX3 coverage test',
          evidenceIds: [dimension === 'sound_naturalness' ? ra.evidenceId : rf.evidenceId],
          ...override(dimension),
        })),
        subtractionCheck: { packagingRemovedWouldLoseInfo: true, removableElements: [], note: 'fix3' },
        technicalDecodeOnly: false,
        visualEvidenceInspected: true,
        audioEvidenceInspected: true,
      }) as Promise<{
        passed: boolean;
        honestyLabel: string;
        blockedReasons: string[];
        coverageSummary: { isContinuousVisualVerified: boolean; isFullAudioVerified: boolean };
      }>;

    // 1. contact_sheet 空档 [2100, 3100]（位于 ~1.3s 与 ~4.0s 之间）用于 rhythm_mechanical -> 必须拦截
    const gapSheet = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [cs.evidenceId], startMs: 2100, endMs: 3100 } : {},
    );
    assert.equal(gapSheet.passed, false);
    assert.equal(gapSheet.honestyLabel, 'unverified_blocked');

    // 2. contact_sheet 声明全片 [0, 23000] 证明 rhythm_mechanical -> 必须拦截（不能当连续观看）
    const fullSheetRhythm = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [cs.evidenceId], startMs: 0, endMs: 23000 } : {},
    );
    assert.equal(fullSheetRhythm.passed, false);
    assert.equal(fullSheetRhythm.honestyLabel, 'unverified_blocked');

    // 3. full_frame (1000ms) 声明邻接 [1350, 1450]（旧 ±500ms 假窗口）-> 必须拦截
    const adjFrame = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [rf.evidenceId], startMs: 1350, endMs: 1450 } : {},
    );
    assert.equal(adjFrame.passed, false);
    assert.equal(adjFrame.honestyLabel, 'unverified_blocked');

    // 4. full_frame (1000ms) 命中 [1000, 1020] -> 允许通过，且诚实标明非连续逐帧验证
    const hitFrame = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [rf.evidenceId], startMs: 1000, endMs: 1020 } : {},
    );
    assert.equal(hitFrame.passed, true);
    assert.equal(hitFrame.honestyLabel, 'actual_multimodal_checked');
    assert.equal(hitFrame.coverageSummary.isContinuousVisualVerified, false);
    assert.equal(hitFrame.coverageSummary.isFullAudioVerified, true);

    // 5. full_frame (1000ms) 声明远端 [2100, 3100] -> 必须拦截
    const farFrame = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [rf.evidenceId], startMs: 2100, endMs: 3100 } : {},
    );
    assert.equal(farFrame.passed, false);
    assert.equal(farFrame.honestyLabel, 'unverified_blocked');

    // 6. 允许九宫格用于整体构图与内容概览（visual_repetition / intent_alignment / template_cliche / mobile_readability），不强制逐帧
    const sheetOverview = await submit((d) => {
      if (d === 'visual_repetition' || d === 'intent_alignment') return { evidenceIds: [cs.evidenceId], startMs: 0, endMs: 23000 };
      if (d === 'template_cliche' || d === 'mobile_readability') return { evidenceIds: [cs.evidenceId] };
      return {};
    });
    assert.equal(sheetOverview.passed, true);
    assert.equal(sheetOverview.coverageSummary.isContinuousVisualVerified, false);

    // 7. 九宫格用于概览维度但指向无采样空档 [2100, 3100] -> 仍必须拦截
    const sheetOverviewGap = await submit((d) =>
      d === 'visual_repetition' ? { evidenceIds: [cs.evidenceId], startMs: 2100, endMs: 3100 } : {},
    );
    assert.equal(sheetOverviewGap.passed, false);
    assert.equal(sheetOverviewGap.honestyLabel, 'unverified_blocked');

    // 8. 缺失 timestamps 的 contact_sheet 不得回退成 [0, duration] 证明区间
    const led = v.get<Record<string, { meta?: Record<string, unknown> }>>('evidence-ledger', {});
    const savedTs = led[cs.evidenceId].meta?.timestamps;
    delete led[cs.evidenceId].meta!.timestamps;
    v.put('evidence-ledger', led);
    const noTs = await submit((d) =>
      d === 'visual_repetition' ? { evidenceIds: [cs.evidenceId], startMs: 0, endMs: 23000 } : {},
    );
    assert.equal(noTs.passed, false);
    assert.equal(noTs.honestyLabel, 'unverified_blocked');
    led[cs.evidenceId].meta!.timestamps = savedTs;
    v.put('evidence-ledger', led);

    // 9. 模拟密集采样 frame_sequence（每 250ms 一帧，4 fps）用于 rhythm_mechanical [0, 1000] -> 通过并标记连续/密集已验
    const denseId = 'ev_dense_seq';
    led[denseId] = {
      ...((led[rf.evidenceId] as unknown) as Record<string, unknown>),
      evidenceId: denseId,
      kind: 'frame_sequence',
      meta: { sampledTimesMs: [0, 250, 500, 750, 1000], verifiedSampledTimes: true },
    } as { meta?: Record<string, unknown> };
    v.put('evidence-ledger', led);
    const denseOk = await submit((d) =>
      d === 'rhythm_mechanical' ? { evidenceIds: [denseId], startMs: 0, endMs: 1000 } : {},
    );
    assert.equal(denseOk.passed, true);
    assert.equal(denseOk.coverageSummary.isContinuousVisualVerified, true);
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
