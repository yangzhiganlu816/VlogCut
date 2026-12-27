import fs from 'node:fs';
import path from 'node:path';
import {
  shouldSimplifyStoryboard,
  storyboardInputSchema,
  storyboardPatchSchema,
  validateStoryboardTimeline,
  type StoryboardDocument,
} from '@vlogcut/core/director';
import { HeadlessSceneRenderer } from '@vlogcut/media';
import { readShots } from './library.js';
import { project } from './plans.js';
import { shortId, Vault } from './vault.js';

const STORYBOARD_KEY = 'beta2/storyboard';

export function getStoryboard(v: Vault): StoryboardDocument | null {
  return v.get<StoryboardDocument | null>(STORYBOARD_KEY, null);
}

export async function createStoryboard(v: Vault, rawInput: unknown): Promise<StoryboardDocument> {
  const input = storyboardInputSchema.parse(rawInput);
  return v.lock(async () => {
    const now = Date.now();
    const { totalDurationMs, warnings } = validateStoryboardTimeline(input.scenes);
    const simplified = input.simplified || shouldSimplifyStoryboard(input.complexity, input.scenes.length);
    const requiresUserGate = !(simplified && input.autoAdvanceSimple);
    const proj = project(v);
    const lib = v.get<{ revision?: string }>('library/manifest', {});
    const storyboardId = shortId('sb', v.id, input.title, now);
    const revision = shortId('sbrev', storyboardId, input.scenes, now);
    const doc: StoryboardDocument = {
      ...input,
      simplified,
      storyboardId,
      revision,
      libraryRevision: lib.revision,
      projectRevision: proj.revision,
      totalDurationMs,
      requiresUserGate,
      warnings,
      createdAt: now,
      updatedAt: now,
    };
    v.put(STORYBOARD_KEY, doc);
    return doc;
  });
}

export async function updateStoryboard(
  v: Vault,
  input: { expectedRevision: string; patches: unknown[]; explanation?: string },
): Promise<StoryboardDocument> {
  return v.lock(async () => {
    const cur = getStoryboard(v);
    if (!cur) throw Error('当前工程尚无 Storyboard，请先调用 storyboard.create');
    if (cur.revision !== input.expectedRevision) {
      throw Error(`Storyboard 版本过期（期望 ${input.expectedRevision}，当前 ${cur.revision}），请先读取最新 storyboard.get`);
    }
    const nextScenes = [...cur.scenes];
    for (const raw of input.patches) {
      const p = storyboardPatchSchema.parse(raw);
      const idx = nextScenes.findIndex((s) => s.sceneId === p.sceneId);
      if (idx < 0) throw Error(`未找到分镜：${p.sceneId}`);
      const merged = { ...nextScenes[idx], ...p.patch };
      if (merged.endMs <= merged.startMs) throw Error(`分镜 ${p.sceneId} 的 endMs 必须大于 startMs`);
      nextScenes[idx] = merged;
    }
    const { totalDurationMs, warnings } = validateStoryboardTimeline(nextScenes);
    const now = Date.now();
    const updated: StoryboardDocument = {
      ...cur,
      scenes: nextScenes,
      explanation: input.explanation ?? cur.explanation,
      totalDurationMs,
      warnings,
      revision: shortId('sbrev', cur.storyboardId, nextScenes, now),
      updatedAt: now,
    };
    v.put(STORYBOARD_KEY, updated);
    return updated;
  });
}

export async function previewStoryboard(
  v: Vault,
  opts: { sceneIds?: string[]; maxPreviews?: number } = {},
) {
  const cur = getStoryboard(v);
  if (!cur) throw Error('当前工程尚无 Storyboard，请先调用 storyboard.create');
  const shotMap = new Map(readShots(v).map((s) => [s.shotId, s]));
  const targets = cur.scenes
    .filter((s) => !opts.sceneIds || opts.sceneIds.includes(s.sceneId))
    .slice(0, opts.maxPreviews ?? 8);
  const previewDir = path.join(v.project, '.vlogcut', 'storyboard-previews');
  fs.mkdirSync(previewDir, { recursive: true });
  const renderer = new HeadlessSceneRenderer();
  const previews: Array<{ sceneId: string; previewPath?: string; kind: 'scene_frame' | 'shot_ref' | 'unpreviewed'; note: string }> = [];
  try {
    for (const sc of targets) {
      const htmlRef = sc.sourceRefs.find((r) => r.scenePath && r.scenePath.toLowerCase().endsWith('.html'));
      if (htmlRef?.scenePath) {
        const absHtml = v.store.resolveSafeProjectFile(v.id, htmlRef.scenePath);
        if (fs.existsSync(absHtml)) {
          const outFile = path.join(previewDir, `${sc.sceneId}.png`);
          const midSec = ((htmlRef.inMs ?? 0) + (htmlRef.outMs ?? sc.endMs - sc.startMs)) / 2000;
          const res = await renderer.rasterizeFrame({
            htmlPath: absHtml,
            outputPath: outFile,
            timeSec: midSec,
            width: 640,
            height: 360,
          });
          previews.push({
            sceneId: sc.sceneId,
            previewPath: path.relative(v.project, outFile).replaceAll('\\', '/'),
            kind: 'scene_frame',
            note: res.usedBrowser ? '低成本动态场景单帧预览（未拍平 MP4）' : '无浏览器回退占位帧（非真实渲染）',
          });
          continue;
        }
      }
      const shotRef = sc.sourceRefs.find((r) => r.shotId && shotMap.has(r.shotId));
      if (shotRef?.shotId) {
        const s = shotMap.get(shotRef.shotId)!;
        previews.push({
          sceneId: sc.sceneId,
          kind: 'shot_ref',
          note: `对应实拍镜头 ${s.shotId}（${s.sourcePath} ${s.startMs}-${s.endMs}ms）；如需画面请调用 evidence.observe 取真实帧。`,
        });
      } else {
        previews.push({
          sceneId: sc.sceneId,
          kind: 'unpreviewed',
          note: '暂无可预览源文件，请补充 scenePath 或已索引 shotId。',
        });
      }
    }
  } finally {
    renderer.dispose();
  }
  return {
    storyboardId: cur.storyboardId,
    revision: cur.revision,
    simplified: cur.simplified,
    requiresUserGate: cur.requiresUserGate,
    previews,
    note: '仅生成低成本预演与引用索引，未渲染完整成片、未修改时间轴。',
  };
}
