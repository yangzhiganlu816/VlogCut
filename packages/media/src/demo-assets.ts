import fs from 'node:fs';
import path from 'node:path';
import { execBinary, getFfmpegPath } from './ffmpeg.js';

export async function ensureDemoAssets(projectDir: string): Promise<string[]> {
  const assetsDir = path.join(projectDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const created: string[] = [];

  const clip1 = path.join(assetsDir, 'vlog_clip_1.mp4');
  if (!fs.existsSync(clip1)) {
    // 8s talking-head style demo clip with 3 audible bursts separated by silent pauses
    // Bursts: 0.3..2.1s, 3.3..5.0s, 6.2..7.8s (leaving ~1.2s silent gaps for Jump-Cut!)
    const audioExpr =
      "0.35*sin(2*PI*340*t)*(between(t,0.3,2.1)+between(t,3.3,5.0)+between(t,6.2,7.8))";
    const res = await execBinary(getFfmpegPath(), [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=8',
      '-f',
      'lavfi',
      '-i',
      `aevalsrc='${audioExpr}':s=44100:d=8`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      clip1,
    ]);
    if (res.code !== 0) throw new Error(`Failed to synthesize demo clip1: ${res.stderr}`);
    created.push('assets/vlog_clip_1.mp4');
  }

  const clip2 = path.join(assetsDir, 'vlog_clip_2.mp4');
  if (!fs.existsSync(clip2)) {
    const res = await execBinary(getFfmpegPath(), [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'smptebars=size=1280x720:rate=30:duration=5',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0.18*sin(2*PI*440*t)*between(t,0.2,4.6)':s=44100:d=5",
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      clip2,
    ]);
    if (res.code !== 0) throw new Error(`Failed to synthesize demo clip2: ${res.stderr}`);
    created.push('assets/vlog_clip_2.mp4');
  }

  return created;
}
