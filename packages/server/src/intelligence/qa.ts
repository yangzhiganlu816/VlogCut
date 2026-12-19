import fs from 'node:fs';
import path from 'node:path';
import { getProjectDuration, type ProjectDocument } from '@vlogcut/core';
import {
  getProxyRelativePath,
  getFfmpegPath,
  probeMediaMetadata,
  runMedia,
  mediaFilters,
  generateFullFrame,
  sourceHash,
} from '@vlogcut/media';
import { project } from './plans.js';
import { readShots,manifest, transcripts } from './library.js';
import { runTechniqueAudit,mapSegment } from '@vlogcut/core/intelligence';
import { Vault } from './vault.js';
import { history } from '../history.js';
export interface Issue {
  severity: 'ERROR' | 'WARNING' | 'SUGGESTION' | 'INTENTIONAL' | 'UNVERIFIED';
  at: number;
  message: string;
  clipId?: string;
}
export async function inspect(v: Vault, doc: ProjectDocument = project(v).doc) {
  const issues: Issue[] = runTechniqueAudit(doc,readShots(v));
  const report = (message: string, at = 0, severity: Issue['severity'] = 'WARNING', clipId?: string) =>
    issues.push({ severity, message, at, clipId });
  const m = manifest(v);
  const sources = new Map(m.assets.map((a) => [a.sourcePath, a]));
  const seen = new Set<string>();
  const ids = new Set<string>();
  const visuals: { at: number; end: number }[] = [];
  const total = getProjectDuration(doc);
  let visualEnd = 0;
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    let last = 0;
    const clips = t.clips.filter((c) => !c.disabled).sort((a, b) => a.at - b.at);
    for (const [i, c] of clips.entries()) {
      const end = c.at + c.duration;
      const issue = (text: string, level: Issue['severity'] = 'WARNING') => report(text, c.at, level, c.id);
      if (ids.has(c.id)) issue('重复片段 ID', 'ERROR');
      ids.add(c.id);
      if (
        !Number.isFinite(end) ||
        c.at < 0 ||
        c.outPoint <= c.inPoint ||
        Math.abs((c.outPoint - c.inPoint) / c.speed - c.duration) > 0.002
      )
        issue('音画映射异常', 'ERROR');
      const prior=clips[i-1];
      const joined=prior&&(Math.abs(last-c.at-(prior.transitionOut?.duration??0))<.002||c.type==='audio'&&c.fadeIn&&prior.fadeOut);
      if (!joined&&c.at < last - 0.002) issue(c.type === 'subtitle' ? '字幕重叠' : '同轨重叠，确认是否预期');
      last = Math.max(last, end);
      if (c.duration < 0.16) issue('极短片段', 'SUGGESTION');
      if (['image', 'video', 'scene'].includes(c.type)) {
        visuals.push({ at: c.at, end });
        visualEnd = Math.max(end, visualEnd);
      }
      if (
        c.type === 'subtitle' &&
        (c.transform.left < doc.width * 0.04 ||
          c.transform.top < doc.height * 0.04 ||
          c.transform.top + c.transform.height > doc.height * 0.96 ||
          c.transform.left + c.transform.width > doc.width * 0.96)
      )
        issue('字幕可能超出安全区');
      if (c.type === 'audio' && !c.fadeOut && i < clips.length - 1 && (!c.shotGroup||c.shotGroup!==clips[i+1].shotGroup) && Math.abs(end - clips[i + 1].at) < 0.02)
        issue('音频硬切，请试听', 'SUGGESTION');
      if (c.filter.lutPath && !fs.existsSync(v.store.resolveSafeProjectFile(v.id, c.filter.lutPath)))
        issue('LUT 缺失', 'ERROR');
      if (!c.src) continue;
      const file = v.store.resolveSafeProjectFile(v.id, c.src);
      if (!fs.existsSync(file)) {
        issue('素材离线：' + c.src, 'ERROR');
        continue;
      }
      const a = sources.get(c.src);
      if (!a) {
        if (c.type !== 'scene') issue('素材未索引，无法核查替换', 'UNVERIFIED');
        continue;
      }
      if (!seen.has(c.src)) {
        if ((await sourceHash(file)) !== a.sourceHash) issue('素材内容已替换', 'ERROR');
        seen.add(c.src);
      }
      if (c.type !== 'image' && Math.round(c.outPoint * 1000) > a.durationMs + 2) issue('源时间越界', 'ERROR');
      if (i && c.src === clips[i - 1].src && c.inPoint === clips[i - 1].inPoint)
        issue('相邻重复画面', 'SUGGESTION');
      if (!c.muted && transcripts(v, a.assetId).some((l) => mapSegment(c, l)?.partial))
        issue('剪点经过对白，请试听');
    }
  }
  let until = 0;
  for (const x of visuals.sort((a, b) => a.at - b.at)) {
    if (x.at > until + 0.04) report(`画面空隙 ${(x.at - until).toFixed(2)}s`, until);
    until = Math.max(until, x.end);
  }
  if (total > until + 0.04) report('画面先于工程结束', until);
  for (const t of doc.tracks)
    for (const c of t.clips)
      if (c.type === 'adjustment' && c.at + c.duration > visualEnd + 0.04) report('调整层超出画面', c.at);
  const film = v.store.resolveSafeProjectFile(v.id, 'film.html');
  const dir = path.join(v.project, '.vlogcut', 'history');
  if (
    fs.existsSync(dir) &&
    fs.readdirSync(dir).filter((f) => /^\d+-.*\.json$/.test(f)).length !== history(film).length
  )
    report('历史快照校验失败', 0, 'ERROR');
  for (const f of await v.store.listMediaFiles(v.id)) {
    const proxy = fs.statSync(path.join(v.project, getProxyRelativePath(f.relativePath)), {
      throwIfNoEntry: false,
    });
    if (proxy && proxy.mtimeMs < (f.modifiedAtMs ?? 0)) report('代理过期：' + f.relativePath);
  }
  if (doc.tracks.some((t) => t.locked)) report('锁定内容由提交时逐轨校验；未指定历史对照', 0, 'UNVERIFIED');
  report('故事连贯、表情、节奏和 B-Roll 匹配需 Agent 依据画面复核', 0, 'UNVERIFIED');
  return issues;
}
export async function inspectExport(v: Vault, rel: string) {
  if (!rel.startsWith('exports/')) throw Error('成片须位于 exports');
  const file = v.source(rel);
  const meta = await probeMediaMetadata(file);
  const filters = await mediaFilters();
  const vf = ['blackdetect', 'freezedetect']
    .filter((k) => filters.includes(k))
    .map((k) => (k === 'blackdetect' ? 'blackdetect=d=0.25' : 'freezedetect=n=-55dB:d=2'));
  const af = ['silencedetect', 'ebur128']
    .filter((k) => filters.includes(k))
    .map((k) => (k === 'silencedetect' ? 'silencedetect=n=-48dB:d=4' : 'ebur128=peak=true:framelog=verbose'));
  const { stderr } = await runMedia(getFfmpegPath(), [
    '-nostdin',
    '-hide_banner',
    '-nostats',
    '-xerror',
    '-i',
    file,
    ...(vf.length ? ['-vf', vf.join(',')] : []),
    ...(meta.hasAudio && af.length ? ['-af', af.join(',')] : []),
    '-f',
    'null',
    '-',
  ]);
  const issues: Issue[] = [];
  for (const f of ['blackdetect', 'freezedetect', 'silencedetect', 'ebur128'])
    if (!filters.includes(f)) issues.push({ severity: 'UNVERIFIED', at: 0, message: 'FFmpeg 缺少 ' + f });
  for (const match of stderr.matchAll(/(black_start|freeze_start|silence_start)\s*[:=]\s*([\d.]+)/g))
    issues.push({ at: Number(match[2]), message: match[1], severity: 'WARNING' });
  if (!meta.hasAudio) issues.push({ at: 0, message: '无音轨', severity: 'WARNING' });
  const { doc } = project(v);
  const caption = doc.tracks.flatMap((t) => t.clips).find((c) => c.type === 'subtitle');
  const frames = [];
  for (const time of [
    ...new Set(
      [0.1, 0.5, 0.9].map((f) => f * meta.duration).concat(caption ? [caption.at + caption.duration / 2] : []),
    ),
  ]) {
    if (time >= meta.duration) continue;
    const img = await generateFullFrame(file, time, path.join(v.project, '.vlogcut', 'cache', 'intelligence'), {
      format: 'jpg',
      maxEdge: 1280,
    });
    frames.push({ time, image: '.vlogcut/cache/intelligence/' + path.basename(img.imagePath) });
  }
  if (caption)
    issues.push({ at: caption.at, message: '已抽取字幕时点，文字可见性需查看原帧', severity: 'UNVERIFIED' });
  return {
    meta: { ...meta, filePath: rel },
    decodable: true,
    lufs: stderr.match(/I:\s+(-?[\d.]+) LUFS/)?.[1],
    truePeakDb: stderr.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1],
    frames,
    issues,
  };
}
