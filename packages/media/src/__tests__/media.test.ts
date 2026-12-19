import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addClip,
  applyBatchOps,
  addTrack,
  applyLutToClip,
  createEmptyProject,
  generateBuiltinCubeLutContent,
  generateOpenFilmSceneHtml,
  TEXT_PRESETS,
  updateTrack,
  upsertClipKeyframe,
} from '@vlogcut/core';
import {
  buildAssFileContent,
  captureFrame,
  computeSpeechSegments,
  detectBeats,
  detectSilences,
  ensureDemoAssets,
  ensureSfxFile,
  execBinary,
  extractWaveform,
  generateProxyMedia,
  getFfmpegPath,
  getProxyStatus,
  HeadlessSceneRenderer,
  probeMedia,
  renderProjectToMp4,
  resolveAssFontName,
} from '../index.js';

test('media engine probes, detects silences, captures frame, and renders MP4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-media-'));
  try {
    await ensureDemoAssets(tmpDir);
    const clip1Path = path.join(tmpDir, 'assets', 'vlog_clip_1.mp4');
    assert.ok(fs.existsSync(clip1Path));

    const info = await probeMedia(clip1Path, 'assets/vlog_clip_1.mp4');
    assert.equal(info.kind, 'video');
    assert.equal(info.width, 1280);
    assert.equal(info.height, 720);
    assert.ok((info.duration ?? 0) >= 7.5);
    assert.equal(info.hasAudio, true);

    const waveform = await extractWaveform(clip1Path, 40);
    assert.equal(waveform.length, 40);
    assert.equal(Math.max(...waveform), 1);
    assert.ok(Math.min(...waveform) < 0.2);

    const silences = await detectSilences(clip1Path, { noiseDb: -30, minDuration: 0.4 });
    assert.ok(silences.length >= 2, `Expected >=2 silences, got ${silences.length}`);

    const speech = computeSpeechSegments(info.duration ?? 8, silences);
    assert.ok(speech.length >= 2, `Expected >=2 speech segments, got ${speech.length}`);

    const frameOut = path.join(tmpDir, 'frame.png');
    await captureFrame(clip1Path, 1.0, frameOut);
    assert.ok(fs.existsSync(frameOut));
    assert.ok(fs.statSync(frameOut).size > 500);

    let doc = createEmptyProject('media-test', 'Media Render Test', 1280, 720, 30);
    doc = addClip(doc, {
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      audioEq: 'voice-denoise',
      at: 0,
      inPoint: 0,
      outPoint: 2.5,
    }).project;
    doc = addClip(doc, {
      trackId: 'track-audio',
      type: 'audio',
      src: 'assets/vlog_clip_2.mp4',
      audioEq: 'auto-duck',
      at: 0,
      inPoint: 0,
      outPoint: 2.5,
      volume: 0.4,
    }).project;
    doc = addClip(doc, {
      trackId: 'track-text',
      type: 'subtitle',
      at: 0.2,
      inPoint: 0,
      outPoint: 2.0,
      text: {
        content: '测试中文字幕渲染',
        fontFamily: 'Microsoft YaHei',
        fontSize: 48,
        color: '#ffe44d',
        strokeColor: '#000000',
        strokeWidth: 3,
        bold: true,
        align: 'center',
      },
    }).project;

    const progress: number[] = [];
    const subtitle = doc.tracks.flatMap(t => t.clips).find(c => c.type === 'subtitle')!;
    subtitle.at = 59.999;
    assert.match(buildAssFileContent(doc, 640, 360), /Dialogue: 0,0:01:00\.00,/);
    subtitle.at = 0.2;
    const rendered = await renderProjectToMp4(tmpDir, doc, {
      outputPath: 'exports/test_out.mp4',
      width: 640,
      height: 360,
      fps: 24,
      loudnessTarget: 'youtube-14',
    }, pct => progress.push(pct));
    assert.ok(progress.some(p => p > 5 && p < 100));
    assert.equal(progress.at(-1), 100);
    assert.ok(fs.existsSync(rendered.outputPath));
    const outInfo = await probeMedia(rendered.outputPath);
    assert.ok((outInfo.duration ?? 0) >= 2.0);
    assert.equal(outInfo.width, 640);
    assert.equal(outInfo.height, 360);

    // Test procedural SFX & beat detection
    const sfx = await ensureSfxFile(tmpDir, 'whoosh');
    assert.ok(fs.existsSync(sfx.absPath));
    const sfxInfo = await probeMedia(sfx.absPath);
    assert.equal(sfxInfo.kind, 'audio');

    const beatRes = await detectBeats(clip1Path);
    assert.ok(beatRes.bpm >= 60);
    assert.ok(Array.isArray(beatRes.beats));

    // Regression: OpenFilm HTML scene rasterization + overrides + PiP borderRadius/opacity/warmth/rotate/alpha-fade
    const sceneDir = path.join(tmpDir, 'scenes');
    fs.mkdirSync(sceneDir, { recursive: true });
    const sceneFile = path.join(sceneDir, 'badge_test.html');
    fs.writeFileSync(
      sceneFile,
      generateOpenFilmSceneHtml({
        template: 'location-badge',
        title: '原始地点',
        subtitle: 'SHANGHAI',
        duration: 1.2,
        width: 640,
        height: 360,
      }),
      'utf8'
    );

    const sr = new HeadlessSceneRenderer();
    try {
      const seq = await sr.rasterize({
        htmlPath: sceneFile,
        cacheRootDir: path.join(tmpDir, '.vlogcut', 'cache'),
        width: 640,
        height: 360,
        fps: 15,
        inPoint: 0,
        outPoint: 1.0,
        speed: 1,
        overrides: [{ at: '#title', text: '重审验证打卡' }],
      });
      assert.ok(seq.frameCount >= 12);
      assert.ok(fs.existsSync(seq.framePattern.replace('%05d', '00001')));
    } finally {
      sr.dispose();
    }

    let sceneDoc = createEmptyProject('scene-render-test', 'Scene Render Test', 640, 360, 24);
    sceneDoc = addTrack(sceneDoc, { id: 'track-ov', name: 'Overlay', kind: 'video', position: 'top' }).project;
    sceneDoc = addClip(sceneDoc, {
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
      filter: { presetId: 'warm', brightness: 0.04, contrast: 1.08, saturation: 1.15, warmth: 0.3, vignette: 0.25 },
    }).project;
    sceneDoc = addClip(sceneDoc, {
      trackId: 'track-ov',
      type: 'video',
      src: 'assets/vlog_clip_2.mp4',
      at: 0.1,
      inPoint: 0,
      outPoint: 1.2,
      fadeIn: 0.3,
      fadeOut: 0.3,
      transform: {
        left: 410,
        top: 210,
        width: 192,
        height: 108,
        rotate: 3,
        opacity: 0.88,
        borderRadius: 16,
        objectFit: 'cover',
      },
    }).project;
    sceneDoc = addClip(sceneDoc, {
      trackId: 'track-ov',
      type: 'scene',
      src: 'scenes/badge_test.html',
      at: 0,
      inPoint: 0,
      outPoint: 1.2,
      overrides: [{ at: '#title', text: '重审验证打卡' }],
      transform: {
        left: 0,
        top: 0,
        width: 640,
        height: 360,
        rotate: 0,
        opacity: 1,
        borderRadius: 0,
        objectFit: 'contain',
      },
    }).project;

    const sceneOut = await renderProjectToMp4(tmpDir, sceneDoc, {
      outputPath: 'exports/scene_pip_out.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    assert.ok(fs.existsSync(sceneOut.outputPath));
    const sceneOutInfo = await probeMedia(sceneOut.outputPath);
    assert.equal(sceneOutInfo.width, 640);
    assert.equal(sceneOutInfo.height, 360);
    assert.ok((sceneOutInfo.duration ?? 0) >= 1.2);

    // Regression: 540p NVENC Proxy Generation + Cache Reuse
    const [proxyRes, sameProxy] = await Promise.all([
      generateProxyMedia(tmpDir, 'assets/vlog_clip_1.mp4'),
      generateProxyMedia(tmpDir, 'assets/vlog_clip_1.mp4'),
    ]);
    assert.equal(proxyRes, sameProxy);
    assert.equal(proxyRes.reused, false);
    assert.ok(fs.existsSync(proxyRes.absPath));
    const proxyProbe = await probeMedia(proxyRes.absPath);
    assert.equal(proxyProbe.height, 540);
    assert.equal(getProxyStatus(tmpDir, 'assets/vlog_clip_1.mp4').proxyStatus, 'ready');
    const cachedRes = await generateProxyMedia(tmpDir, 'assets/vlog_clip_1.mp4');
    assert.equal(cachedRes.reused, true);

    // Regression: Cubic-Bezier Keyframe Curve (scale + pan + rotate) MP4 Render
    let kfDoc = createEmptyProject('kf-render', 'KF Render', 640, 360, 24);
    kfDoc = addClip(kfDoc, {
      id: 'kf-clip',
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
    }).project;
    kfDoc = upsertClipKeyframe(kfDoc, 'kf-clip', {
      time: 0,
      scale: 1.0,
      left: 0,
      top: 0,
      rotate: 0,
      opacity: 1,
      easing: 'cubic-bezier',
      bezier: [0.34, 1.35, 0.64, 1],
    }).project;
    kfDoc = upsertClipKeyframe(kfDoc, 'kf-clip', {
      time: 1.5,
      scale: 1.18,
      left: 24,
      top: -12,
      rotate: 4,
      opacity: 1,
      easing: 'ease-out',
    }).project;
    const kfOut = await renderProjectToMp4(tmpDir, kfDoc, {
      outputPath: 'exports/kf_curve_out.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    assert.ok(fs.existsSync(kfOut.outputPath));
    const kfOutInfo = await probeMedia(kfOut.outputPath);
    assert.equal(kfOutInfo.width, 640);
    assert.equal(kfOutInfo.height, 360);

    // Regression: .cube 3D LUT partial blend + film grain + 2026 HUD frame + bilingual & karaoke ASS subtitles
    fs.mkdirSync(path.join(tmpDir, 'luts'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'luts', 'fuji_classic_nc.cube'),
      generateBuiltinCubeLutContent('fuji-nc'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'scenes', 'rec_hud.html'),
      generateOpenFilmSceneHtml({
        template: 'rec-timecode-hud',
        title: '2026 / 12 / 10',
        subtitle: 'BAT 72%',
        width: 640,
        height: 360,
        duration: 1.5,
      }),
      'utf8'
    );

    let trendDoc = createEmptyProject('trend-render', '2026 Trend Render', 640, 360, 24);
    trendDoc = addTrack(trendDoc, { id: 'track-ov', name: '视觉叠加', kind: 'overlay', position: 'top' }).project;
    trendDoc = addClip(trendDoc, {
      id: 'v-trend',
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
    }).project;
    trendDoc = applyLutToClip(trendDoc, 'v-trend', {
      lutPath: 'luts/fuji_classic_nc.cube',
      lutName: '富士 Classic NC',
      lutIntensity: 0.72,
      grain: 0.3,
    }).project;
    trendDoc = addClip(trendDoc, {
      trackId: 'track-ov',
      type: 'scene',
      src: 'scenes/rec_hud.html',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
      transform: { left: 0, top: 0, width: 640, height: 360, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'contain' },
    }).project;
    const biPreset = TEXT_PRESETS.find((t) => t.id === 'xhs-bilingual-minimal')!;
    const karaPreset = TEXT_PRESETS.find((t) => t.id === 'trend-karaoke-pop')!;
    trendDoc = addClip(trendDoc, {
      trackId: 'track-text',
      type: 'subtitle',
      at: 0,
      inPoint: 0,
      outPoint: 0.75,
      text: { ...biPreset.style, content: '城市慢游日记' },
    }).project;
    trendDoc = addClip(trendDoc, {
      trackId: 'track-text',
      type: 'subtitle',
      at: 0.75,
      inPoint: 0,
      outPoint: 0.75,
      text: { ...karaPreset.style, content: '逐词弹跳重点高亮' },
    }).project;

    trendDoc = applyBatchOps(trendDoc,[{op:'add_adjustment',at:0.25,duration:0.8,filter:{saturation:0.5,contrast:1.1,grain:0.12,lutPath:'luts/fuji_classic_nc.cube',lutIntensity:0.35}}]).project;
    const trendOut = await renderProjectToMp4(tmpDir, trendDoc, {
      outputPath: 'exports/trend_2026_lut_out.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    assert.ok(fs.existsSync(trendOut.outputPath));
    const trendInfo = await probeMedia(trendOut.outputPath);
    assert.equal(trendInfo.width, 640);
    assert.equal(trendInfo.height, 360);
    assert.ok((trendInfo.duration ?? 0) >= 1.4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('render regression: keyframed opacity animates in MP4 and hidden tracks are silenced', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-reg-'));
  try {
    await ensureDemoAssets(tmpDir);

    // 1) Opacity keyframes (0.05 -> 1) must animate in the exported MP4, matching preview.
    let doc = createEmptyProject('op-reg', 'Opacity Reg', 640, 360, 24);
    doc = addClip(doc, {
      id: 'op-clip',
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
    }).project;
    doc = upsertClipKeyframe(doc, 'op-clip', {
      time: 0,
      scale: 1,
      left: 0,
      top: 0,
      rotate: 0,
      opacity: 0.05,
      easing: 'linear',
    }).project;
    doc = upsertClipKeyframe(doc, 'op-clip', {
      time: 1.5,
      scale: 1,
      left: 0,
      top: 0,
      rotate: 0,
      opacity: 1,
      easing: 'linear',
    }).project;

    const out = await renderProjectToMp4(tmpDir, doc, {
      outputPath: 'exports/op_reg.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    assert.ok(fs.existsSync(out.outputPath));
    const info = await probeMedia(out.outputPath);
    assert.equal(info.width, 640);
    assert.equal(info.height, 360);

    // Early frame (low opacity over black) must be much darker than the late frame.
    const meanLuma = async (timeSec: number): Promise<number> => {
      const png = path.join(tmpDir, `op_${timeSec}.png`);
      await captureFrame(out.outputPath, timeSec, png);
      const res = await execBinary(getFfmpegPath(), [
        '-v',
        'error',
        '-i',
        png,
        '-vf',
        'format=gray',
        '-f',
        'rawvideo',
        'pipe:1',
      ]);
      const buf = res.stdout;
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i];
      return buf.length ? sum / buf.length : 0;
    };
    const early = await meanLuma(0.1);
    const late = await meanLuma(1.3);
    assert.ok(
      late > early + 15,
      `expected opacity fade-in: early=${early.toFixed(1)} late=${late.toFixed(1)}`
    );

    // 2) A hidden audio track must NOT contribute audio to the export (matches preview).
    let silentDoc = createEmptyProject('hidden-reg', 'Hidden Reg', 640, 360, 24);
    silentDoc = addClip(silentDoc, {
      id: 'muted-v',
      trackId: 'track-main',
      type: 'video',
      src: 'assets/vlog_clip_1.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
      volume: 0,
    }).project;
    silentDoc = addClip(silentDoc, {
      id: 'hidden-a',
      trackId: 'track-audio',
      type: 'audio',
      src: 'assets/vlog_clip_2.mp4',
      at: 0,
      inPoint: 0,
      outPoint: 1.5,
      volume: 0.8,
    }).project;
    silentDoc = updateTrack(silentDoc, 'track-audio', { hidden: true }, 'human').project;

    const silentOut = await renderProjectToMp4(tmpDir, silentDoc, {
      outputPath: 'exports/hidden_reg.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });

    // The renderer always emits a (silent) audio stream, so verify the hidden track
    // contributes no sound by measuring mean absolute sample amplitude.
    const meanAbsAudio = async (file: string): Promise<number> => {
      const res = await execBinary(getFfmpegPath(), [
        '-v',
        'error',
        '-i',
        file,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        's16le',
        'pipe:1',
      ]);
      const buf = res.stdout;
      let sum = 0;
      let n = 0;
      for (let i = 0; i + 1 < buf.length; i += 2) {
        sum += Math.abs(buf.readInt16LE(i));
        n += 1;
      }
      return n ? sum / n / 32768 : 0;
    };
    const hiddenLevel = await meanAbsAudio(silentOut.outputPath);
    assert.ok(hiddenLevel < 0.002, `hidden track should be silent, got ${hiddenLevel.toFixed(4)}`);

    // Control: the same track visible must be clearly audible.
    const visibleDoc = updateTrack(silentDoc, 'track-audio', { hidden: false }, 'human').project;
    const visibleOut = await renderProjectToMp4(tmpDir, visibleDoc, {
      outputPath: 'exports/visible_reg.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    const visibleLevel = await meanAbsAudio(visibleOut.outputPath);
    assert.ok(
      visibleLevel > hiddenLevel + 0.01,
      `visible track should be audible: hidden=${hiddenLevel.toFixed(4)} visible=${visibleLevel.toFixed(4)}`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ASS export parity: sans-serif font, backgrounds, karaoke pill, and path safety', async () => {
  const font = resolveAssFontName('"PingFang SC", "Microsoft YaHei", sans-serif');
  assert.notEqual(font, 'SimSun');
  assert.equal(resolveAssFontName('"Songti SC", "STSong", "SimSun", serif'), 'SimSun');

  let doc = createEmptyProject('ass-parity', 'ASS Parity', 640, 360, 24);
  const whiteSub = TEXT_PRESETS.find((t) => t.id === 'vlog-white-sub')!;
  const pillSub = TEXT_PRESETS.find((t) => t.id === 'trend-karaoke-pill')!;
  doc = addClip(doc, {
    id: 'white',
    trackId: 'track-text',
    type: 'subtitle',
    at: 0,
    inPoint: 0,
    outPoint: 0.8,
    text: { ...whiteSub.style, content: '白色背景字幕' },
  }).project;
  const assWhite = buildAssFileContent(doc, 640, 360);
  assert.match(assWhite, /Style: BgBox/);
  assert.match(assWhite, /Dialogue:.*,BgBox,,/);
  assert.match(assWhite, /\\fnMicrosoft YaHei/);

  let pillDoc = createEmptyProject('ass-pill', 'ASS Pill', 640, 360, 24);
  pillDoc = addClip(pillDoc, {
    id: 'pill',
    trackId: 'track-text',
    type: 'subtitle',
    at: 0,
    inPoint: 0,
    outPoint: 0.8,
    text: { ...pillSub.style, content: '逐词弹跳重点' },
  }).project;
  const assPill = buildAssFileContent(pillDoc, 640, 360);
  assert.match(assPill, /Style: KaraPill/);
  assert.match(assPill, /Dialogue:.*,KaraPill,,/);
  assert.ok(assPill.includes('\\3c&H0AD6FF&'), 'expected yellow pill background BGR');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-ass-'));
  try {
    const out = await renderProjectToMp4(tmpDir, pillDoc, {
      outputPath: 'exports/pill.mp4',
      width: 640,
      height: 360,
      fps: 24,
    });
    assert.ok(fs.existsSync(out.outputPath));
    const png = path.join(tmpDir, 'pill_frame.png');
    await captureFrame(out.outputPath, 0.1, png);
    const raw = await execBinary(getFfmpegPath(), [
      '-v',
      'error',
      '-i',
      png,
      '-vf',
      'scale=160:90',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ]);
    let yellowPixels = 0;
    for (let i = 0; i + 2 < raw.stdout.length; i += 3) {
      const r = raw.stdout[i];
      const g = raw.stdout[i + 1];
      const b = raw.stdout[i + 2];
      if (r > 180 && g > 140 && b < 110) yellowPixels += 1;
    }
    assert.ok(yellowPixels > 8, `expected visible yellow karaoke pill, got ${yellowPixels} pixels`);

    // Renderer output paths cannot escape the project directory.
    await assert.rejects(
      () =>
        renderProjectToMp4(tmpDir, pillDoc, {
          outputPath: '../outside.mp4',
          width: 640,
          height: 360,
          fps: 24,
        }),
      /Forbidden/
    );
    await assert.rejects(
      () =>
        renderProjectToMp4(tmpDir, pillDoc, {
          outputPath: path.join(tmpDir, 'absolute-outside.mp4'),
          width: 640,
          height: 360,
          fps: 24,
        }),
      /relative to the project directory/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
