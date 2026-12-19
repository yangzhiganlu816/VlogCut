import fs from 'node:fs';
import path from 'node:path';
import { SFX_CATALOG, type SfxId } from '@vlogcut/core';
import { execBinary, getFfmpegPath } from './ffmpeg.js';

export interface SfxResult {
  id: SfxId;
  relativePath: string;
  absPath: string;
  duration: number;
}

/**
 * Synthesizes crisp procedural Vlog sound effects into assets/sfx_<id>.mp3 via FFmpeg.
 */
export async function ensureSfxFile(projectDir: string, sfxId: SfxId): Promise<SfxResult> {
  const def = SFX_CATALOG.find((s) => s.id === sfxId) ?? SFX_CATALOG[0];
  const assetsDir = path.join(projectDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const filename = `sfx_${def.id}.mp3`;
  const absPath = path.join(assetsDir, filename);
  const relativePath = `assets/${filename}`;

  if (fs.existsSync(absPath)) {
    return { id: def.id, relativePath, absPath, duration: def.duration };
  }

  let inputExpr = '';
  let af = '';
  switch (def.id) {
    case 'whoosh':
      inputExpr = "aevalsrc='0.45*(random(0)-0.5)*sin(PI*t/0.6)':s=44100:d=0.6";
      af = 'bandpass=f=700:width_type=h:w=900,afade=t=in:st=0:d=0.18,afade=t=out:st=0.25:d=0.35';
      break;
    case 'pop':
      inputExpr = "aevalsrc='0.55*sin(2*PI*(520-1800*t)*t)*exp(-22*t)':s=44100:d=0.18";
      af = 'afade=t=out:st=0.08:d=0.1';
      break;
    case 'shutter':
      inputExpr =
        "aevalsrc='0.6*(random(0)-0.5)*(exp(-80*t)+0.8*exp(-80*max(0,t-0.08))*gte(t,0.08))':s=44100:d=0.25";
      af = 'highpass=f=900';
      break;
    case 'ding':
      inputExpr =
        "aevalsrc='(0.35*sin(2*PI*1046.5*t)+0.22*sin(2*PI*1567.98*t)+0.12*sin(2*PI*2093*t))*exp(-4.2*t)':s=44100:d=0.9";
      af = 'afade=t=out:st=0.6:d=0.3';
      break;
    case 'glitch':
      inputExpr =
        "aevalsrc='0.35*sin(2*PI*(220+1200*floor(mod(t*40,3)))*t)*(0.5+0.5*sin(2*PI*65*t))':s=44100:d=0.35";
      af = 'afade=t=out:st=0.22:d=0.13';
      break;
    case 'riser':
      inputExpr = "aevalsrc='0.35*sin(2*PI*(140+620*t*t)*t)*(t/1.5)':s=44100:d=1.5";
      af = 'afade=t=in:st=0:d=0.2,afade=t=out:st=1.35:d=0.15';
      break;
  }

  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', inputExpr];
  if (af) args.push('-af', af);
  args.push('-c:a', 'libmp3lame', '-b:a', '128k', absPath);

  const res = await execBinary(getFfmpegPath(), args);
  if (res.code !== 0 || !fs.existsSync(absPath)) {
    throw new Error(`Failed to synthesize SFX ${def.id}: ${res.stderr}`);
  }
  return { id: def.id, relativePath, absPath, duration: def.duration };
}

export async function detachAudioToFile(srcAbsPath: string, outAbsPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(outAbsPath), { recursive: true });
  const res = await execBinary(getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-i',
    srcAbsPath,
    '-vn',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    outAbsPath,
  ]);
  if (res.code !== 0 || !fs.existsSync(outAbsPath)) {
    throw new Error(`Failed to detach audio: ${res.stderr}`);
  }
}
