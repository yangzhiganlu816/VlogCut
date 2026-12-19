import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject, defaultClipForDoc } from '../packages/core/dist/index.js';
import { generateProxyMedia, probeMedia, renderProjectToMp4 } from '../packages/media/dist/index.js';

async function main() {
  const srcDir = process.argv[2];
  if (!srcDir) throw Error('请显式提供已获授权的测试素材目录');
  if (!fs.existsSync(srcDir)) {
    throw new Error('Source assets directory not found: ' + srcDir);
  }
  const files = fs
    .readdirSync(srcDir)
    .filter((n) => /\.(mp4|mov)$/i.test(n))
    .sort()
    .slice(0, 4);
  if (!files.length) throw new Error('No video files in ' + srcDir);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-bench-render-'));
  try {
    fs.mkdirSync(path.join(work, 'assets'), { recursive: true });
    for (const f of files) fs.copyFileSync(path.join(srcDir, f), path.join(work, 'assets', f));

    // Pre-generate 540p proxies (as standard import/prepare flow)
    const proxyStart = Date.now();
    for (const f of files) {
      await generateProxyMedia(work, 'assets/' + f);
    }
    const proxyElapsedMs = Date.now() - proxyStart;

    const doc = createEmptyProject('bench-render', '480p 渲染基准', 1920, 1080, 30);
    const vTrack = doc.tracks.find((t) => t.kind === 'video');
    let cursor = 0;
    for (let i = 0; i < files.length; i++) {
      const rel = 'assets/' + files[i];
      const info = await probeMedia(path.join(work, rel), rel);
      const dur = Math.min(3.25, Math.max(1.5, (info.duration ?? 4) * 0.4));
      vTrack.clips.push(
        defaultClipForDoc(doc, {
          id: 'clip-' + i,
          type: 'video',
          src: rel,
          at: cursor,
          inPoint: 1.0,
          outPoint: 1.0 + dur,
          duration: dur,
        }),
      );
      cursor += dur;
    }

    const opts = {
      width: 854,
      height: 480,
      fps: 15,
      crf: 28,
      fastPreview: true,
      preferProxy: true,
      useBlockCache: true,
    };

    const cold = await renderProjectToMp4(work, doc, opts);
    const warm = await renderProjectToMp4(work, doc, opts);

    // Modify 1 clip only
    vTrack.clips[1].inPoint = 1.5;
    vTrack.clips[1].outPoint = 1.5 + vTrack.clips[1].duration;
    const partial = await renderProjectToMp4(work, doc, opts);

    // Baseline 2.7 mode (without proxy, fastPreview, or block cache)
    const baseline27 = await renderProjectToMp4(work, doc, { width: 854, height: 480, fps: 15, crf: 28 });

    console.log(
      JSON.stringify(
        {
          clipCount: files.length,
          timelineDurationSec: Number(cursor.toFixed(3)),
          proxyPrebuildMs: proxyElapsedMs,
          v27Baseline480pMs: baseline27.elapsedMs,
          v30Cold480pMs: cold.elapsedMs,
          v30ColdTimings: cold.timings,
          v30Warm480pMs: warm.elapsedMs,
          v30WarmTimings: warm.timings,
          v30SingleClipEdit480pMs: partial.elapsedMs,
          v30PartialTimings: partial.timings,
        },
        null,
        2,
      ),
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
