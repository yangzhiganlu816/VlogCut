import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addClip,
  createEmptyProject,
  generateCollageBrollHtml,
  generateOpenFilmSceneHtml,
  parseFilmHtml,
  serializeFilmHtml,
  type ClipOverride,
} from '@vlogcut/core';
import { detectGpuCapabilities, HeadlessSceneRenderer, inspectSceneContract } from '../index.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test('Beta2 inspectSceneContract: valid OpenFilm HTML, reverse attrs, non-deterministic warnings, and selectors', () => {
  const validHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=1920, height=1080">
</head>
<body>
  <h1 id="title">Title</h1>
  <p id="subtitle" data-edit-key="hero-cta">Sub</p>
  <span data-edit-key="badge-color">Badge</span>
  <span data-edit-key="badge-color">Duplicate Badge</span>
  <script>
    window.film = {
      ready: document.fonts.ready,
      frame(t) { return t; }
    };
  </script>
</body>
</html>`;

  const report = inspectSceneContract(validHtml);
  assert.equal(report.valid, true);
  assert.equal(report.hasViewport, true);
  assert.equal(report.hasWindowFilmFrame, true);
  assert.equal(report.hasAsyncReady, true);
  assert.equal(report.warnings.length, 0);
  assert.deepEqual(report.editableSelectors, [
    '#title',
    '#subtitle',
    '[data-edit-key="hero-cta"]',
    '[data-edit-key="badge-color"]',
  ]);

  // Reverse attribute order on viewport meta tag
  const reverseMetaHtml = `<!doctype html><html><head><meta content="width=1280, height=720" name="viewport"></head><body><script>window.film = { frame: (t) => t };</script></body></html>`;
  const reverseReport = inspectSceneContract(reverseMetaHtml);
  assert.equal(reverseReport.hasViewport, true);
  assert.equal(reverseReport.hasWindowFilmFrame, true);
  assert.equal(reverseReport.valid, true);

  // window.film = {} without frame must NOT pass
  const emptyFilmObj = `<!doctype html><html><head><meta name="viewport" content="width=1280, height=720"></head><body><script>window.film = {};</script></body></html>`;
  const emptyFilmReport = inspectSceneContract(emptyFilmObj);
  assert.equal(emptyFilmReport.hasWindowFilmFrame, false);
  assert.equal(emptyFilmReport.valid, false);

  // Regression: standalone function frame() or nested meta.frame must NOT pass, viewport without height must NOT pass,
  // and dotted/colon data-edit-key attributes must be extracted.
  const spoofedFnHtml = `<!doctype html><html><head><meta name="viewport" content="width=1280, height=720"></head><body><script>window.film = {}; function frame(t) { return t; }</script></body></html>`;
  assert.equal(inspectSceneContract(spoofedFnHtml).hasWindowFilmFrame, false);

  const nestedFramePropHtml = `<!doctype html><html><head><meta name="viewport" content="width=1280, height=720"></head><body><script>window.film = { meta: { frame: 1 } };</script></body></html>`;
  assert.equal(inspectSceneContract(nestedFramePropHtml).hasWindowFilmFrame, false);

  const viewportNoHeightHtml = `<!doctype html><html><head><meta name="viewport" content="width=1280"></head><body><script>window.film = { frame(t) { return t; } };</script></body></html>`;
  const noHeightReport = inspectSceneContract(viewportNoHeightHtml);
  assert.equal(noHeightReport.hasViewport, false);
  assert.equal(noHeightReport.valid, false);

  const dottedKeyHtml = `<!doctype html><html><head><meta name="viewport" content="width=1280, height=720"></head><body><div data-edit-key="hero.cta">CTA</div><span data-edit-key="card:title">Title</span><script>window.film = {}; window.film.frame = (t) => t;</script></body></html>`;
  const dottedReport = inspectSceneContract(dottedKeyHtml);
  assert.equal(dottedReport.valid, true);
  assert.ok(dottedReport.editableSelectors.includes('[data-edit-key="hero.cta"]'));
  assert.ok(dottedReport.editableSelectors.includes('[data-edit-key="card:title"]'));

  // Missing viewport + nondeterministic APIs
  const nondetHtml = `<!doctype html><html><head></head><body><script>
    window.film = { frame(t) { return Math.random() + Date.now() + new Date().getTime(); } };
    requestAnimationFrame(loop);
  </script></body></html>`;
  const nondetReport = inspectSceneContract(nondetHtml);
  assert.equal(nondetReport.valid, false);
  assert.equal(nondetReport.hasViewport, false);
  assert.ok(nondetReport.warnings.some((w) => w.includes('viewport')));
  assert.ok(nondetReport.warnings.some((w) => w.includes('requestAnimationFrame')));
  assert.ok(nondetReport.warnings.some((w) => w.includes('Date.now')));
  assert.ok(nondetReport.warnings.some((w) => w.includes('Math.random')));

  // Built-in templates from generateOpenFilmSceneHtml & generateCollageBrollHtml pass inspectSceneContract
  const templates = [
    'vlog-intro',
    'location-badge',
    'chapter-card',
    'kinetic-quote',
    'ruler-progress',
    'terminal-typer',
    'hand-circle-callout',
    'apple-kinetic-title',
    'metric-counter',
    'split-reveal-card',
    'collage-broll',
    'polaroid-frame',
    'film-35mm-frame',
    'rec-timecode-hud',
    'xhs-editorial-title',
    'portrait-pip',
    'quote-card',
    'three-col-spotlight',
    'timeline-stepper',
  ] as const;
  for (const tpl of templates) {
    const html = generateOpenFilmSceneHtml({ template: tpl, title: 'TEST', subtitle: 'SUB', width: 1280, height: 720 });
    const r = inspectSceneContract(html);
    assert.equal(r.hasViewport, true, `${tpl} must emit <meta name="viewport">`);
    assert.equal(r.hasWindowFilmFrame, true, `${tpl} must emit window.film.frame`);
    assert.equal(r.valid, true, `${tpl} must pass inspectSceneContract`);
  }
  const collageReport = inspectSceneContract(generateCollageBrollHtml({ title: 'Collage', width: 1080, height: 1920 }));
  assert.equal(collageReport.valid, true);
});

test('Beta2 ClipOverride round-trip via serializeFilmHtml / parseFilmHtml', () => {
  let doc = createEmptyProject('ov-test', 'Override Roundtrip', 1920, 1080, 30);
  const fullOverride: ClipOverride = {
    at: '[data-edit-key="hero-cta"]',
    text: "Hello <World> & 'VlogCut'",
    style: { backgroundColor: '#112233', '--accent': '#00e0c6', fontSize: '42px' },
    attrs: { 'data-active': 'yes', 'aria-hidden': false, 'data-flag': true, 'data-old': null },
    classAdd: ['active', 'highlight'],
    classRemove: ['muted'],
    hidden: false,
    visible: true,
    transform: 'translateX(12px) scale(1.05)',
    fade: [0.2, 0.4],
    t: [0.5, 2.5],
  };

  doc = addClip(doc, {
    id: 'sc-ov',
    type: 'scene',
    src: 'scenes/hero.html',
    at: 0,
    inPoint: 0,
    outPoint: 4,
    overrides: [fullOverride],
  }).project;

  const html = serializeFilmHtml(doc);
  const reparsed = parseFilmHtml(html, { id: 'ov-test' });
  const sceneClip = reparsed.tracks.flatMap((t) => t.clips).find((c) => c.id === 'sc-ov');
  assert.ok(sceneClip);
  assert.equal(sceneClip.fadeIn, 0.2);
  assert.equal(sceneClip.fadeOut, 0.4);
  assert.deepEqual(sceneClip.overrides, [fullOverride]);
});

test('Beta2 HeadlessSceneRenderer.rasterizeFrame: VLOGCUT_NO_BROWSER=1 & VLOGCUT_CPU_ONLY=1 PNG fallback and validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-beta2-scene-'));
  const prevNoBrowser = process.env.VLOGCUT_NO_BROWSER;
  const prevCpuOnly = process.env.VLOGCUT_CPU_ONLY;

  try {
    const htmlPath = path.join(tmpDir, 'scene.html');
    fs.writeFileSync(
      htmlPath,
      generateOpenFilmSceneHtml({ template: 'location-badge', title: 'CAMBRIDGE', subtitle: '08:30 AM', width: 1280, height: 720 }),
      'utf8',
    );

    // Case A: VLOGCUT_NO_BROWSER=1 deterministic FFmpeg fallback + odd dimension even-rounding + override resilience
    process.env.VLOGCUT_NO_BROWSER = '1';
    const fallbackRenderer = new HeadlessSceneRenderer();
    try {
      assert.equal(fallbackRenderer.available, false);

      // Missing HTML path must throw a clear error
      await assert.rejects(
        () =>
          fallbackRenderer.rasterizeFrame({
            htmlPath: path.join(tmpDir, 'missing.html'),
            outputPath: path.join(tmpDir, 'missing.png'),
            timeSec: 0.5,
            width: 640,
            height: 360,
          }),
        /does not exist/i,
      );

      const outOdd = path.join(tmpDir, 'frame_odd.png');
      const res = await fallbackRenderer.rasterizeFrame({
        htmlPath,
        outputPath: outOdd,
        timeSec: 1.25,
        width: 641,
        height: 361,
        overrides: [
          { at: '#title', text: 'UPDATED', style: { backgroundColor: '#000' }, t: [0.5, 2.0] },
          { at: '[invalid-selector=', text: 'ignored' },
        ],
      });
      assert.equal(res.usedBrowser, false);
      assert.equal(res.timeSec, 1.25);
      const buf = fs.readFileSync(outOdd);
      assert.ok(buf.length > 100);
      assert.deepEqual(buf.subarray(0, 8), PNG_MAGIC);
      assert.equal(buf.readUInt32BE(16), 642);
      assert.equal(buf.readUInt32BE(20), 362);
    } finally {
      fallbackRenderer.dispose();
    }

    // Case B: VLOGCUT_CPU_ONLY=1 (GPU disabled; works with or without browser)
    process.env.VLOGCUT_CPU_ONLY = '1';
    if (prevNoBrowser === undefined) delete process.env.VLOGCUT_NO_BROWSER;
    else process.env.VLOGCUT_NO_BROWSER = prevNoBrowser;

    const gpu = await detectGpuCapabilities(true);
    assert.equal(gpu.vendor, 'cpu');
    assert.equal(gpu.recommendedEncoder, 'libx264');

    const cpuRenderer = new HeadlessSceneRenderer();
    try {
      const outCpu = path.join(tmpDir, 'frame_cpu.png');
      const resCpu = await cpuRenderer.rasterizeFrame({
        htmlPath,
        outputPath: outCpu,
        timeSec: 0.75,
        width: 640,
        height: 360,
        overrides: [
          { at: '#title', text: 'CPU MODE', style: { fontSize: '40px', backgroundColor: 'rgba(0,0,0,0.6)' }, t: [0, 2] },
          { at: '#subtitle', text: 'HIDDEN OUTSIDE WINDOW', t: [5, 6] },
          { at: '[[[bad', text: 'safe' },
        ],
      });
      assert.equal(resCpu.timeSec, 0.75);
      const bufCpu = fs.readFileSync(outCpu);
      assert.ok(bufCpu.length > 100);
      assert.deepEqual(bufCpu.subarray(0, 8), PNG_MAGIC);
      assert.equal(bufCpu.readUInt32BE(16), 640);
      assert.equal(bufCpu.readUInt32BE(20), 360);
    } finally {
      cpuRenderer.dispose();
    }

    // Regression: HeadlessSceneRenderer.rasterize must NOT leak time-windowed ov.t mutations after t > t1
    const ovHtmlPath = path.join(tmpDir, 'ov_window.html');
    fs.writeFileSync(
      ovHtmlPath,
      `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=320, height=180">
  <style>
    body { margin: 0; background: #101014; color: #fff; font-family: sans-serif; }
    #badge { width: 160px; height: 80px; background: rgb(16, 48, 128); margin: 20px; }
    #badge.flash { border: 6px solid #00ff88; }
  </style>
</head>
<body>
  <div id="badge" data-edit-key="hero.badge">BASE</div>
  <script>
    window.film = {
      frame(t) {
        document.getElementById('badge').style.opacity = String(0.8 + (t % 0.1));
      }
    };
  </script>
</body>
</html>`,
      'utf8',
    );

    if (prevNoBrowser === undefined) delete process.env.VLOGCUT_NO_BROWSER;
    else process.env.VLOGCUT_NO_BROWSER = prevNoBrowser;
    const seqRenderer = new HeadlessSceneRenderer();
    try {
      const baseSeq = await seqRenderer.rasterize({
        htmlPath: ovHtmlPath,
        cacheRootDir: path.join(tmpDir, 'cache-base'),
        width: 320,
        height: 180,
        fps: 12,
        inPoint: 0,
        outPoint: 0.5,
        speed: 1,
        overrides: [],
      });
      const ovSeq = await seqRenderer.rasterize({
        htmlPath: ovHtmlPath,
        cacheRootDir: path.join(tmpDir, 'cache-ov'),
        width: 320,
        height: 180,
        fps: 12,
        inPoint: 0,
        outPoint: 0.5,
        speed: 1,
        overrides: [
          {
            at: '#badge',
            text: 'FLASH',
            style: { backgroundColor: 'rgb(255, 0, 0)' },
            classAdd: ['flash'],
            attrs: { 'data-hot': '1' },
            t: [0, 0.2],
          },
        ],
      });
      assert.equal(baseSeq.frameCount, ovSeq.frameCount);
      assert.ok(ovSeq.frameCount >= 6);
      const lastIdx = String(ovSeq.frameCount).padStart(5, '0');
      const baseFirst = fs.readFileSync(baseSeq.framePattern.replace('%05d', '00001'));
      const ovFirst = fs.readFileSync(ovSeq.framePattern.replace('%05d', '00001'));
      const baseLast = fs.readFileSync(baseSeq.framePattern.replace('%05d', lastIdx));
      const ovLast = fs.readFileSync(ovSeq.framePattern.replace('%05d', lastIdx));
      if (ovSeq.usedBrowser) {
        assert.equal(ovFirst.equals(baseFirst), false, 'Frame inside ov.t window must reflect override');
        assert.equal(ovLast.equals(baseLast), true, 'Frame after ov.t window must revert to clean baseline');
      } else {
        assert.deepEqual(ovLast.subarray(0, 8), PNG_MAGIC);
      }
    } finally {
      seqRenderer.dispose();
    }
  } finally {
    if (prevNoBrowser === undefined) delete process.env.VLOGCUT_NO_BROWSER;
    else process.env.VLOGCUT_NO_BROWSER = prevNoBrowser;
    if (prevCpuOnly === undefined) delete process.env.VLOGCUT_CPU_ONLY;
    else process.env.VLOGCUT_CPU_ONLY = prevCpuOnly;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
