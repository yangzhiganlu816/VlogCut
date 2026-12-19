import fs from 'node:fs';
import path from 'node:path';
import { getFfprobePath } from '../ffmpeg.js';
import { runMedia } from './runtime.js';

type Tags = Record<string, string>;
interface Stream {
  codec_type: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: Tags;
  disposition?: { attached_pic?: number };
}
interface Probe {
  format?: { tags?: Tags; duration?: string };
  streams: Stream[];
  frames?: { tags?: Tags }[];
}
function frameRate(rate?: string) {
  const [n, d] = (rate ?? '').split('/').map(Number);
  return n && d ? n / d : undefined;
}
function parseDate(s: string) {
  const value = s.replace(/^(\d{4}):(\d\d):(\d\d) /, '$1-$2-$3T');
  return Date.parse(value);
}
export async function probeMediaMetadata(filePath: string) {
  const image = /\.(png|jpe?g|heic|webp|tiff?|bmp|avif)$/i.test(filePath);
  const { stdout } = await runMedia(getFfprobePath(), [
    '-v',
    'error',
    '-of',
    'json',
    '-show_format',
    '-show_streams',
    ...(image ? ['-show_frames', '-read_intervals', '%+#1'] : []),
    path.resolve(filePath),
  ]);
  const probe = JSON.parse(stdout.toString()) as Probe;
  const video = probe.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = probe.streams.find((s) => s.codec_type === 'audio');
  if (!video && !audio) throw new Error('未找到有效音视频流');
  const tags = new Map<string, string>();
  for (const group of [audio?.tags, video?.tags, probe.format?.tags, probe.frames?.[0]?.tags]) {
    for (const [k, v] of Object.entries(group ?? {})) if (v) tags.set(k.toLowerCase(), v);
  }
  const tag = (...names: string[]) => names.map((k) => tags.get(k)).find(Boolean);
  const dateKeys = [
    'datetimeoriginal',
    'date_time_original',
    'exif:datetimeoriginal',
    'com.apple.quicktime.creationdate',
    'creation_time',
    'datetime',
    'date',
  ];
  const dateKey = dateKeys.find((k) => tags.has(k) && Number.isFinite(parseDate(tags.get(k)!)));
  const rawTime = dateKey ? tags.get(dateKey)! : undefined;
  const capture = rawTime ? new Date(parseDate(rawTime)) : (await fs.promises.stat(filePath)).mtime;
  const date =
    rawTime?.match(/^\d{4}[-:]\d\d[-:]\d\d/)?.[0].replaceAll(':', '-') ??
    [
      capture.getFullYear(),
      String(capture.getMonth() + 1).padStart(2, '0'),
      String(capture.getDate()).padStart(2, '0'),
    ].join('-');
  const location = tag('com.apple.quicktime.location.iso6709', 'location', 'location-eng', 'gpscoordinates');
  const coords = location?.match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  const gps = coords
    ? { latitude: Number(coords[1]), longitude: Number(coords[2]), raw: location }
    : location || tags.has('gpslatitude')
      ? {
          raw: location,
          latitude: tag('gpslatitude'),
          longitude: tag('gpslongitude'),
          latitudeRef: tag('gpslatituderef'),
          longitudeRef: tag('gpslongituderef'),
        }
      : undefined;
  return {
    filePath,
    date,
    capturedAt: capture.toISOString(),
    timeSource: dateKey ?? 'mtime',
    rawTime,
    gps,
    deviceModel: tag('com.apple.quicktime.model', 'model', 'camera_model', 'exif:model'),
    make: tag('com.apple.quicktime.make', 'make'),
    width: video?.width,
    height: video?.height,
    fps: image ? undefined : (frameRate(video?.avg_frame_rate) ?? frameRate(video?.r_frame_rate)),
    duration: Number(probe.format?.duration ?? video?.duration ?? audio?.duration) || 0,
    hasAudio: !!audio,
    hasVideo: !!video,
    image,
  };
}
export type MediaMetadata = Awaited<ReturnType<typeof probeMediaMetadata>>;
export interface MediaLibraryIndex {
  total: number;
  days: { date: string; groups: MediaMetadata[][] }[];
}
export function clusterMedia(rows: readonly MediaMetadata[]): MediaLibraryIndex {
  const days = new Map<string, MediaMetadata[][]>();
  for (const item of [...rows].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))) {
    const groups = days.get(item.date) ?? [];
    const last = groups.at(-1)?.at(-1);
    if (!last || Date.parse(item.capturedAt) - Date.parse(last.capturedAt) > 90 * 60000) groups.push([]);
    groups.at(-1)!.push(item);
    days.set(item.date, groups);
  }
  return {
    total: rows.length,
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, groups]) => ({ date, groups })),
  };
}
export async function buildMediaLibraryIndex(files: readonly string[]) {
  return clusterMedia(await Promise.all(files.map(probeMediaMetadata)));
}
