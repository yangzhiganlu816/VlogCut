import { createHash } from 'node:crypto';
import { serializeFilmHtml } from '../film-html.js';
import { getProjectDuration } from '../timeline-ops.js';
import type { ProjectDocument, Clip, Track } from '../types.js';

export const revisionOf = (html: string) => createHash('sha256').update(html).digest('hex').slice(0, 24);
type Snapshot = { project: ProjectDocument; revision: string };
type Index = { tracks: Map<string, string>; clips: Map<string, string>; settings: string };
// 只缓存指纹，不持有字幕、视频和完整历史文档。冷启动可由服务端提供已校验快照。
const indexes = new Map<string, Index>();
export function getTimelineDigest(
  timeline: ProjectDocument | Snapshot,
  sinceRevision?: string,
  loadBase?: (revision: string) => ProjectDocument | undefined,
) {
  const doc = 'project' in timeline ? timeline.project : timeline;
  const revision = 'project' in timeline ? timeline.revision : revisionOf(serializeFilmHtml(doc));
  const { tracks, updatedAt, ...settings } = doc;
  const summary = {
    projectId: doc.id,
    name: doc.name,
    duration: getProjectDuration(doc),
    canvas: [doc.width, doc.height, doc.fps],
    trackCount: tracks.length,
    clipCount: tracks.reduce((n, t) => n + t.clips.length, 0),
    revision,
  };
  const key = (r: string) => JSON.stringify([doc.id, r]);
  if (sinceRevision === revision) return { ...summary, timelineUnchanged: true as const };
  let base = sinceRevision ? indexes.get(key(sinceRevision)) : undefined;
  if (!base && sinceRevision && loadBase) {
    const previous = loadBase(sinceRevision);
    if (previous) {
      getTimelineDigest({ project: previous, revision: sinceRevision });
      base = indexes.get(key(sinceRevision));
    }
  }
  const index: Index = { tracks: new Map(), clips: new Map(), settings: revisionOf(JSON.stringify(settings)) };
  const changedTracks: (Omit<Track, 'clips'> & { position: number })[] = [];
  const changedClips: (Clip & { trackId: string; position: number })[] = [];
  tracks.forEach(({ clips, ...track }, position) => {
    const row = { ...track, position };
    const hash = revisionOf(JSON.stringify(row));
    index.tracks.set(track.id, hash);
    if (base?.tracks.get(track.id) !== hash) changedTracks.push(row);
    clips.forEach((clip, i) => {
      const row = { ...clip, trackId: track.id, position: i };
      const hash = revisionOf(JSON.stringify(row));
      index.clips.set(clip.id, hash);
      if (base?.clips.get(clip.id) !== hash) changedClips.push(row);
    });
  });
  indexes.set(key(revision), index);
  while (indexes.size > 50) indexes.delete(indexes.keys().next().value!);
  return {
    ...summary,
    timelineUnchanged: false as const,
    delta: !!base,
    reset: !!sinceRevision && !base,
    settings: base?.settings === index.settings ? undefined : settings,
    tracks: changedTracks,
    clips: changedClips,
    removedTrackIds: base ? [...base.tracks.keys()].filter((id) => !index.tracks.has(id)) : [],
    removedClipIds: base ? [...base.clips.keys()].filter((id) => !index.clips.has(id)) : [],
  };
}
