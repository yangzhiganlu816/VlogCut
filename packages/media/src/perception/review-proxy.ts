import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { getFfmpegPath } from '../ffmpeg.js';
import { runMedia } from './runtime.js';
export interface ProxySource {
  file: string;
  id: string;
  durationMs: number;
  hasAudio: boolean;
  startMs?: number;
}
export async function reviewProxy(sources: ProxySource[], output: string) {
  if (!sources.length || sources.reduce((n, s) => n + s.durationMs, 0) > 600000)
    throw Error('代理需要 0–600 秒精选片段');
  const args: string[] = [],
    graph: string[] = [];
  const font =
    process.platform === 'win32' ? "fontfile='C\\:/Windows/Fonts/consolab.ttf'" : "font='monospace'";
  let atMs = 0;
  const index = sources.map((s, i) => {
    const startMs = s.startMs ?? 0,
      durationMs = Math.max(250, Math.round(s.durationMs / 250) * 250),
      d = durationMs / 1000;
    args.push('-ss', String(startMs / 1000), '-t', String(s.durationMs / 1000), '-i', s.file);
    graph.push(
      `[${i}:v]setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=0.5,fps=4,trim=end_frame=${durationMs / 250},scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2,setsar=1,drawtext=${font}:text='S${i + 1}  %{pts\\:hms}':x=16:y=h-36:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6[v${i}]`,
    );
    const audio = s.hasAudio
      ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=24000,aformat=channel_layouts=mono,apad`
      : 'anullsrc=r=24000:cl=mono';
    graph.push(`${audio},atrim=duration=${d}[a${i}]`);
    const entry = { label: 'S' + (i + 1), id: s.id, atMs, startMs, durationMs };
    atMs += durationMs;
    return entry;
  });
  if (!fs.existsSync(output)) {
    const tmp = output + '.' + randomUUID() + '.mp4';
    graph.push(sources.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${sources.length}:v=1:a=1[v][a]`);
    try {
      await runMedia(getFfmpegPath(), [
        '-v',
        'error',
        ...args,
        '-filter_complex_threads',
        '3',
        '-filter_complex',
        graph.join(';'),
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        '110k',
        '-maxrate',
        '120k',
        '-bufsize',
        '240k',
        '-r',
        '4',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        tmp,
      ]);
      if (!fs.existsSync(output)) fs.renameSync(tmp, output);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  return { index, seconds: atMs / 1000 };
}
