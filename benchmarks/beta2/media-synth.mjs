import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

export const ASSERT_MUSIC_FORBIDDEN_RE =
  /(?:^|[\s:/_.-])(synthetic|synthesized|bgm_chill|music-signal-green|procedural|generated|programmatic|waveform|anoisesrc|sine|程序合成|波形合成)(?:$|[\s:=/_.-])/i;

export function resolveBenchTempRoot() {
  const custom = process.env.VLOGCUT_BENCH_TMP;
  if (custom && custom.trim()) {
    fs.mkdirSync(custom, { recursive: true });
    return path.resolve(custom);
  }
  const dTmp = 'D:\\VlogCut-Dev\\tmp';
  if (fs.existsSync(dTmp)) {
    return dTmp;
  }
  return os.tmpdir();
}

export function ensureBenchTempIsolated() {
  const tmpRoot = resolveBenchTempRoot();
  process.env.TEMP = tmpRoot;
  process.env.TMP = tmpRoot;
  return tmpRoot;
}

export function assertSafeFilename(filename) {
  if (!filename || typeof filename !== 'string') {
    throw new Error(`Invalid filename: ${String(filename)}`);
  }
  if (path.isAbsolute(filename) || filename.includes('..') || /[A-Za-z]:\\/.test(filename)) {
    throw new Error(`Unsafe absolute or traversal path in media plan: ${filename}`);
  }
  if (ASSERT_MUSIC_FORBIDDEN_RE.test(filename)) {
    throw new Error(`Filename violates assertMusic safety guardrail: ${filename}`);
  }
}

function buildVisualFilter(asset) {
  const size = `${asset.width}x${asset.height}`;
  const fps = asset.fps || 15;
  const dur = asset.durationSec || 5;
  switch (asset.visualPattern) {
    case 'lens_occlusion_then_desk':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=0:y=0:w='if(lt(t,3.5),iw,0)':h=ih:color=0x3a0c0c@0.94:t=fill`;
    case 'campus_morning_gate':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=12:y=12:w=80:h=24:color=0x2d6a4f@0.75:t=fill`;
    case 'friends_courtyard':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=80:y=36:w=160:h=108:color=0x457b9d@0.35:t=fill`;
    case 'sunset_walkway':
      return `color=c=0xc97b42:s=${size}:r=${fps}:d=${dur},drawbox=x='mod(t*28,iw-40)':y=60:w=40:h=80:color=0x1d3557@0.8:t=fill`;
    case 'product_hero_clean':
      return `color=c=0x161b22:s=${size}:r=${fps}:d=${dur},drawbox=x=40:y=24:w=240:h=132:color=0x30363d@0.9:t=fill`;
    case 'desk_unbox_motion':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x='max(0,iw-48-t*45)':y=48:w=48:h=72:color=0xe9c46a@0.85:t=fill`;
    case 'app_ui_steps':
      return `smptebars=size=${size}:rate=${fps}:duration=${dur},drawbox=x=32:y=28:w=256:h=124:color=0x1f2937@0.75:t=fill`;
    case 'desk_alt_pan':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x='min(iw-48,t*45)':y=48:w=48:h=72:color=0x2a9d8f@0.85:t=fill`;
    case 'coast_wide':
      return `color=c=0x1d4e89:s=${size}:r=${fps}:d=${dur},drawbox=x=0:y=110:w=iw:h=70:color=0x4ea8de@0.7:t=fill`;
    case 'street_walk':
      return `testsrc=size=${size}:rate=${fps}:duration=${dur},drawbox=x='mod(t*36,iw-36)':y=40:w=36:h=96:color=0xbc6c25@0.8:t=fill`;
    case 'coffee_cup_detail':
      return `color=c=0x6f4e37:s=${size}:r=${fps}:d=${dur},drawbox=x=115:y=45:w=90:h=90:color=0xf5ebe0@0.9:t=fill`;
    case 'coast_dusk':
      return `color=c=0x3d405b:s=${size}:r=${fps}:d=${dur},drawbox=x=0:y=120:w=iw:h=60:color=0xe07a5f@0.65:t=fill`;
    case 'host_talk_main':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=60:y=90:w=150:h=260:color=0x264653@0.45:t=fill`;
    case 'host_closeup':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=40:y=70:w=190:h=300:color=0x2a9d8f@0.45:t=fill`;
    case 'desk_notes':
      return `color=c=0xf4f1de:s=${size}:r=${fps}:d=${dur},drawbox=x=30:y=100:w=210:h=240:color=0x3d405b@0.3:t=fill`;
    case 'study_lamp':
      return `color=c=0x2b2d42:s=${size}:r=${fps}:d=${dur},drawbox=x=80:y=60:w=110:h=160:color=0xffd166@0.75:t=fill`;
    case 'late_night_desk':
      return `color=c=0x0f172a:s=${size}:r=${fps}:d=${dur},drawbox=x=40:y=40:w=240:h=100:color=0x334155@0.8:t=fill`;
    case 'morning_coffee':
      return `color=c=0x7f5539:s=${size}:r=${fps}:d=${dur},drawbox=x=100:y=36:w=120:h=108:color=0xede0d4@0.85:t=fill`;
    case 'daytime_focus':
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur},drawbox=x=24:y=20:w=272:h=140:color=0x60a5fa@0.35:t=fill`;
    default:
      return `testsrc2=size=${size}:rate=${fps}:duration=${dur}`;
  }
}

function buildAudioFilter(asset) {
  const dur = asset.durationSec || 5;
  switch (asset.audioPattern) {
    case 'campus_ambience':
    case 'breeze_footsteps':
    case 'surf_ambience':
    case 'street_footsteps':
    case 'cafe_ambience':
    case 'desk_ambience':
      return `anoisesrc=d=${dur}:c=pink:r=44100:a=0.09`;
    case 'room_tone_clean':
    case 'room_low':
      return `anoisesrc=d=${dur}:c=pink:r=44100:a=0.04`;
    case 'quiet_then_room':
      return `aevalsrc='0.06*sin(2*PI*220*t)*gt(t,3.8)':s=44100:d=${dur}`;
    case 'voice_duo':
      return `aevalsrc='0.32*sin(2*PI*330*t)*(between(t,0.4,2.6)+between(t,3.0,5.4))':s=44100:d=${dur}`;
    case 'unbox_foley':
      return `aevalsrc='0.28*sin(2*PI*280*t)*between(t,0.5,4.2)':s=44100:d=${dur}`;
    case 'ui_narration':
      return `aevalsrc='0.32*sin(2*PI*350*t)*(between(t,0.3,2.8)+between(t,3.2,7.4))':s=44100:d=${dur}`;
    case 'speech_retake_gap':
      return `aevalsrc='0.38*sin(2*PI*340*t)*(between(t,0.4,3.2)+between(t,3.4,4.8)+between(t,5.2,9.0)+between(t,11.2,13.6))':s=44100:d=${dur}`;
    case 'speech_quiet':
      return `aevalsrc='0.14*sin(2*PI*340*t)*between(t,0.3,5.2)':s=44100:d=${dur}`;
    case 'voiceover_sleep_script':
      return `aevalsrc='0.36*sin(2*PI*320*t)*(between(t,0.3,4.2)+between(t,4.5,9.2)+between(t,9.5,14.2)+between(t,14.5,17.6))':s=44100:d=${dur}`;
    default:
      return `anoisesrc=d=${dur}:c=pink:r=44100:a=0.05`;
  }
}

export function buildOpenFilmSceneHtml(sceneSpec, fixture) {
  const w = sceneSpec.width || fixture.projectConfig?.width || 1280;
  const h = sceneSpec.height || fixture.projectConfig?.height || 720;
  if (sceneSpec.templateId === 'causal_diagram') {
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${w}, height=${h}" />
  <title>睡眠与记忆巩固因果示意图</title>
  <style>
    html, body { margin: 0; width: ${w}px; height: ${h}px; background: #0f172a; color: #f8fafc; font-family: sans-serif; overflow: hidden; }
    .stage { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 28px; }
    .badge { padding: 14px 28px; border: 2px solid #94a3b8; border-radius: 12px; font-size: 28px; background: #1e293b; }
    #mechanism-note { font-size: 22px; color: #cbd5e1; }
  </style>
</head>
<body>
  <section class="stage">
    <h1 id="stage-title" data-edit-key="stage-title">深睡期间的记忆巩固双通道</h1>
    <div class="badge" data-edit-key="step-1">1. 海马体 → 大脑皮层（短期记忆转存）</div>
    <div id="mechanism-note" data-edit-key="mechanism-note">2. 脑脊液节律清理白天代谢废物</div>
  </section>
  <script>
    window.film = {
      ready: Promise.resolve(),
      frame(t) {
        const el = document.querySelector('[data-edit-key="step-1"]');
        if (el) {
          const progress = Math.max(0, Math.min(1, t / 3));
          el.style.opacity = String(0.35 + 0.65 * progress);
        }
      }
    };
  </script>
</body>
</html>
`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${w}, height=${h}" />
  <title>桌面效率小工具参数聚焦标注</title>
  <style>
    html, body { margin: 0; width: ${w}px; height: ${h}px; background: transparent; color: #f8fafc; font-family: sans-serif; overflow: hidden; }
    .callout { position: absolute; right: 64px; top: 88px; padding: 16px 24px; border: 2px solid #e2e8f0; border-radius: 10px; background: rgba(15, 23, 42, 0.86); }
    #callout-label { font-size: 24px; font-weight: 600; margin-bottom: 6px; }
    .metric { font-size: 20px; color: #cbd5e1; }
  </style>
</head>
<body>
  <section class="callout">
    <div id="callout-label" data-edit-key="callout-label">设置面板 → 响应阈值</div>
    <div class="metric" data-edit-key="metric-value">调高灵敏度后立即反馈</div>
  </section>
  <script>
    window.film = {
      ready: Promise.resolve(),
      frame(t) {
        const box = document.querySelector('.callout');
        if (box) {
          const alpha = Math.max(0, Math.min(1, t / 0.5));
          box.style.opacity = String(alpha);
        }
      }
    };
  </script>
</body>
</html>
`;
}

async function resolveFfmpegRunner() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mediaDist = path.resolve(here, '..', '..', 'packages', 'media', 'dist', 'index.js');
  if (fs.existsSync(mediaDist)) {
    try {
      const mod = await import(pathToFileURL(mediaDist).href);
      if (typeof mod.getFfmpegPath === 'function' && typeof mod.execBinary === 'function') {
        const bin = mod.getFfmpegPath();
        return async (args) => mod.execBinary(bin, args);
      }
    } catch {
      // Fallback to direct ffmpeg invocation below
    }
  }
  const bin = process.env.VLOGCUT_FFMPEG_PATH || process.env.FFMPEG_PATH || 'ffmpeg';
  return async (args) => execFileAsync(bin, args, { windowsHide: true });
}

export async function generateGenreSyntheticAssets(fixture, projectDir, options = {}) {
  ensureBenchTempIsolated();
  const assetsDir = path.join(projectDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const runFfmpeg = options.runFfmpeg || (await resolveFfmpegRunner());

  const generatedAssets = [];
  for (const asset of fixture.syntheticMediaPlan?.assets ?? []) {
    assertSafeFilename(asset.filename);
    const outPath = path.join(assetsDir, asset.filename);
    if (asset.kind === 'audio') {
      await runFfmpeg([
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        buildAudioFilter(asset),
        '-c:a',
        'pcm_s16le',
        outPath,
      ]);
    } else {
      await runFfmpeg([
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        buildVisualFilter(asset),
        '-f',
        'lavfi',
        '-i',
        buildAudioFilter(asset),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        outPath,
      ]);
    }
    const stat = fs.statSync(outPath);
    generatedAssets.push({
      filename: asset.filename,
      kind: asset.kind,
      relativePath: `assets/${asset.filename}`,
      absolutePath: outPath,
      bytes: stat.size,
    });
  }

  const generatedScenes = [];
  for (const sceneSpec of fixture.syntheticMediaPlan?.scenes ?? []) {
    assertSafeFilename(sceneSpec.scenePath);
    const rel = sceneSpec.scenePath.replaceAll('\\', '/').replace(/^\/+/, '');
    const outPath = path.join(projectDir, rel);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const html = buildOpenFilmSceneHtml(sceneSpec, fixture);
    fs.writeFileSync(outPath, html, 'utf8');
    const sha256 = crypto.createHash('sha256').update(html, 'utf8').digest('hex');
    generatedScenes.push({
      scenePath: rel,
      absolutePath: outPath,
      sha256,
    });
  }

  return { assets: generatedAssets, scenes: generatedScenes };
}

async function cliMain() {
  const args = process.argv.slice(2);
  const genreArg = args.find((a) => a.startsWith('--genre='))?.split('=')[1];
  const outArg = args.find((a) => a.startsWith('--out='))?.split('=')[1];
  if (!genreArg || !outArg) {
    console.error('Usage: node benchmarks/beta2/media-synth.mjs --genre=<fixtureId> --out=<projectDir>');
    process.exit(2);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const fixturePath = path.join(here, 'fixtures', `${genreArg}.json`);
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const res = await generateGenreSyntheticAssets(fixture, path.resolve(outArg));
  console.log(JSON.stringify({ fixtureId: fixture.fixtureId, ...res }, null, 2));
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  cliMain().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
