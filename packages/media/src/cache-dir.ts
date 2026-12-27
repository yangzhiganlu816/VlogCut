import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Returns the configured external cache root from VLOGCUT_CACHE_DIR, or null if unset.
 */
export function getConfiguredCacheRoot(): string | null {
  const raw = process.env.VLOGCUT_CACHE_DIR?.trim();
  if (!raw) return null;
  return path.resolve(raw);
}

/**
 * Resolves the render/scene/block cache directory for a project.
 * When VLOGCUT_CACHE_DIR is set, isolates each project into a deterministic slug+hash
 * bucket under that root so heavy temporary caches stay off low-space system drives.
 * Otherwise defaults to `<projectDir>/.vlogcut/cache`.
 */
export function resolveProjectCacheDir(projectDir: string, ...subpaths: string[]): string {
  const customRoot = getConfiguredCacheRoot();
  const base = customRoot
    ? (() => {
        const abs = path.resolve(projectDir);
        const hash = crypto.createHash('sha1').update(abs.toLowerCase()).digest('hex').slice(0, 10);
        const slug =
          path
            .basename(abs)
            .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
            .slice(0, 32) || 'project';
        return path.join(customRoot, `${slug}_${hash}`);
      })()
    : path.join(projectDir, '.vlogcut', 'cache');
  return subpaths.length > 0 ? path.join(base, ...subpaths) : base;
}

export interface StorageSpaceInfo {
  path: string;
  freeBytes: number | null;
  freeGiB: number | null;
  lowSpaceWarning: boolean;
}

/**
 * Inspects available disk space for a target path (falls back to nearest existing parent).
 */
export function inspectStorageSpace(targetPath: string, warnBelowGiB = 3): StorageSpaceInfo {
  const resolved = path.resolve(targetPath);
  let probePath = resolved;
  while (!fs.existsSync(probePath)) {
    const parent = path.dirname(probePath);
    if (parent === probePath) break;
    probePath = parent;
  }
  try {
    if (typeof fs.statfsSync === 'function' && fs.existsSync(probePath)) {
      const stat = fs.statfsSync(probePath);
      const freeBytes = Number(stat.bavail) * Number(stat.bsize);
      if (Number.isFinite(freeBytes) && freeBytes >= 0) {
        const freeGiB = Number((freeBytes / (1024 ** 3)).toFixed(2));
        return {
          path: resolved,
          freeBytes,
          freeGiB,
          lowSpaceWarning: freeGiB < warnBelowGiB,
        };
      }
    }
  } catch {
    // ignore unsupported filesystem statfs errors
  }
  return {
    path: resolved,
    freeBytes: null,
    freeGiB: null,
    lowSpaceWarning: false,
  };
}
