import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { MediaFileInfo } from '../types';
import { Film, Image as ImageIcon, Music } from 'lucide-react';

// 只为看得见的素材取一帧；全局串行，不为每个时间轴片段保留播放器。
const cache = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();
function notify(key: string) {
  listeners.get(key)?.forEach((fn) => fn());
}
function useCover(url: string) {
  const subscribe = useCallback(
    (fn: () => void) => {
      const bucket = listeners.get(url) ?? new Set<() => void>();
      bucket.add(fn);
      listeners.set(url, bucket);
      return () => {
        bucket.delete(fn);
        if (!bucket.size) listeners.delete(url);
      };
    },
    [url],
  );
  return useSyncExternalStore(subscribe, () => cache.get(url));
}
let queue = Promise.resolve();
function sample(url: string, video: boolean): Promise<string> {
  return new Promise((resolve) => {
    const el = video ? document.createElement('video') : new Image();
    const timer = window.setTimeout(() => finish(''), 6500);
    function finish(result: string) {
      clearTimeout(timer);
      el.onerror = el.onload = null;
      if (el instanceof HTMLVideoElement) {
        el.onloadeddata = null;
        el.removeAttribute('src');
        el.load();
      }
      if (result) {
        if (cache.size >= 96) {
          const oldest = cache.keys().next().value!;
          cache.delete(oldest);
          notify(oldest);
        }
        cache.set(url, result);
        notify(url);
      }
      resolve(result);
    }
    function paint() {
      try {
        const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        if (!w || !h) return finish('');
        const canvas = document.createElement('canvas');
        canvas.width = 288;
        canvas.height = 162;
        const scale = Math.max(288 / w, 162 / h);
        canvas
          .getContext('2d')!
          .drawImage(el, (288 - w * scale) / 2, (162 - h * scale) / 2, w * scale, h * scale);
        finish(canvas.toDataURL('image/jpeg', 0.8));
      } catch {
        finish('');
      }
    }
    el.onerror = () => finish('');
    if (el instanceof HTMLVideoElement) {
      el.muted = true;
      el.preload = 'auto';
      el.onloadeddata = paint;
    } else el.onload = paint;
    el.src = url;
  });
}
function sourceUrl(media: MediaFileInfo, projectId: string) {
  const proxy = media.proxyStatus === 'ready' && media.proxyPath;
  const src = proxy || media.relativePath;
  return `/api/projects/${encodeURIComponent(projectId)}/files/${src.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')}?v=${(proxy ? media.proxyModifiedAtMs : media.modifiedAtMs) ?? 0}`;
}
export function ClipCover({ media, projectId }: { media: MediaFileInfo; projectId: string }) {
  const url = sourceUrl(media, projectId);
  const image = useCover(url);
  return (
    <div
      className="clip-picture"
      data-picture={image ? true : undefined}
      style={image ? { backgroundImage: `url("${image}")` } : undefined}
    />
  );
}
export function MediaCover({ media, projectId }: { media: MediaFileInfo; projectId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const url = sourceUrl(media, projectId);
  const cover = useCover(url);
  useEffect(() => {
    if (media.kind === 'audio' || !ref.current) return;
    let live = true,
      visible = false,
      enqueued = false;
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) {
        enqueued = false;
        return;
      }
      if (enqueued || cache.has(url)) return;
      enqueued = true;
      queue = queue
        .then(async () => {
          if (!live || !visible) {
            enqueued = false;
            return;
          }
          if (!cache.has(url)) {
            const ok = await sample(url, media.kind === 'video');
            if (!ok) enqueued = false;
          }
        })
        .catch(() => {
          enqueued = false;
        });
    });
    observer.observe(ref.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [url, media.kind]);
  const Icon = media.kind === 'audio' ? Music : media.kind === 'image' ? ImageIcon : Film;
  const seconds = Math.floor(media.duration ?? 0);
  return (
    <div ref={ref} className="media-cover">
      {cover ? <img alt="" draggable={false} src={cover} /> : <Icon size={21} />}
      {seconds > 0 && (
        <span>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </span>
      )}
    </div>
  );
}
