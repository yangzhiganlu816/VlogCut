import fs from 'node:fs';
import path from 'node:path';
import {
  generateOpenFilmSceneHtml,
  type ClipOverride,
  type SceneTemplateId,
  type SceneTemplateItem,
} from '@vlogcut/core';
import { HeadlessSceneRenderer, inspectSceneContract } from '@vlogcut/media';
import { project } from './plans.js';
import { shortId, Vault } from './vault.js';

function assertSafeSceneRelPath(rel: string): string {
  const normalized = rel.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!normalized.endsWith('.html') || normalized.includes('..') || path.isAbsolute(normalized)) {
    throw Error('场景路径必须是工程内相对 .html 文件，禁止越界路径');
  }
  return normalized;
}

export function validateSceneFile(v: Vault, opts: { scenePath?: string; htmlContent?: string }) {
  let content = opts.htmlContent;
  let resolvedRel: string | undefined;
  if (!content && opts.scenePath) {
    resolvedRel = assertSafeSceneRelPath(opts.scenePath);
    const abs = v.store.resolveSafeProjectFile(v.id, resolvedRel);
    if (!fs.existsSync(abs)) throw Error(`场景文件不存在：${resolvedRel}`);
    content = fs.readFileSync(abs, 'utf8');
  }
  if (!content) throw Error('必须提供 scenePath 或 htmlContent');
  const report = inspectSceneContract(content);
  return {
    scenePath: resolvedRel,
    ...report,
    policyNote: '可编辑动态场景应保持为独立 HTML 挂载（<iframe src="...">），不要默认全部预渲染成 MP4。',
  };
}

export async function createEditableScene(
  v: Vault,
  input: {
    scenePath?: string;
    htmlContent?: string;
    template?: SceneTemplateId;
    title?: string;
    subtitle?: string;
    accentColor?: string;
    width?: number;
    height?: number;
    imageSrc?: string;
    tag?: string;
    credit?: string;
    position?: 'left' | 'right';
    question?: string;
    items?: SceneTemplateItem[];
    collageItems?: string[];
    atSec?: number;
    durationSec?: number;
    trackId?: string;
    clipName?: string;
    overrides?: ClipOverride[];
    addToTimeline?: boolean;
    expectedRevision?: string;
  },
) {
  const cur = project(v);
  const dur = Math.max(0.2, input.durationSec ?? 4);
  let htmlContent = input.htmlContent;
  if (!htmlContent) {
    if (!input.template) {
      throw Error('必须提供 htmlContent 或官方 template 名称');
    }
    htmlContent = generateOpenFilmSceneHtml({
      template: input.template,
      title: input.title,
      subtitle: input.subtitle,
      accentColor: input.accentColor,
      duration: dur,
      width: input.width ?? cur.doc.width,
      height: input.height ?? cur.doc.height,
      imageSrc: input.imageSrc,
      tag: input.tag,
      credit: input.credit,
      position: input.position,
      question: input.question,
      items: input.items,
      collageItems: input.collageItems,
    });
  }

  const rawPath =
    input.scenePath?.trim() ||
    (input.template ? `scenes/${input.template}_${shortId('tpl', input.template, input.title ?? '')}.html` : '');
  if (!rawPath) throw Error('必须提供 scenePath 或官方 template 名称');
  const rel = assertSafeSceneRelPath(rawPath);
  const report = inspectSceneContract(htmlContent);
  if (!report.hasWindowFilmFrame || !report.hasViewport) {
    throw Error(`动态场景未满足 OpenFilm 契约：${report.warnings.join(' ')}`);
  }
  const abs = v.store.resolveSafeProjectFile(v.id, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, htmlContent, 'utf8');

  if (!input.addToTimeline) {
    return { scenePath: rel, template: input.template, addedToTimeline: false, contract: report };
  }

  if (input.expectedRevision && cur.revision !== input.expectedRevision) {
    throw Error(`工程版本已变化（期望 ${input.expectedRevision}，当前 ${cur.revision}），场景已写入文件但未修改时间轴`);
  }
  const doc = structuredClone(cur.doc);
  let targetTrack = input.trackId ? doc.tracks.find((t) => t.id === input.trackId) : undefined;
  if (!targetTrack) {
    targetTrack = doc.tracks.find((t) => t.kind === 'overlay' && !t.locked);
    if (!targetTrack) {
      targetTrack = { id: 'track-scenes', name: '动态场景', kind: 'overlay', clips: [] };
      doc.tracks.unshift(targetTrack);
    }
  }
  if (targetTrack.locked) {
    throw Error(`目标轨道已锁定（${targetTrack.id}），拒绝写入动态场景`);
  }
  const clipId = shortId('scene', rel, input.atSec ?? 0);
  targetTrack.clips.push({
    id: clipId,
    type: 'scene',
    name: input.clipName ?? input.title ?? path.basename(rel, '.html'),
    src: rel,
    at: Math.max(0, input.atSec ?? 0),
    inPoint: 0,
    outPoint: dur,
    duration: dur,
    speed: 1,
    volume: 1,
    transform: { left: 0, top: 0, width: doc.width, height: doc.height, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'contain' },
    filter: { presetId: 'original', brightness: 0, contrast: 1, saturation: 1, warmth: 0 },
    overrides: input.overrides?.length ? input.overrides : undefined,
    origin: 'AI_SUGGESTED',
  });
  const saved = await v.store.saveProject(v.id, doc, {
    source: 'system',
    action: 'scene.create_editable',
    summary: `挂载可编辑 OpenFilm 场景 ${rel}`,
  });
  return {
    scenePath: rel,
    template: input.template,
    addedToTimeline: true,
    clipId,
    trackId: targetTrack.id,
    projectRevision: saved.revision,
    contract: report,
  };
}

export async function updateSceneOverrides(
  v: Vault,
  input: {
    clipId: string;
    overrides: ClipOverride[];
    expectedRevision: string;
    replace?: boolean;
  },
) {
  const cur = project(v);
  if (cur.revision !== input.expectedRevision) {
    throw Error(`工程版本已变化（期望 ${input.expectedRevision}，当前 ${cur.revision}），拒绝覆盖 overrides`);
  }
  const doc = structuredClone(cur.doc);
  let updatedClip: { trackId: string; clipId: string; src?: string; overrides: ClipOverride[] } | undefined;
  for (const t of doc.tracks) {
    const clip = t.clips.find((c) => c.id === input.clipId);
    if (!clip) continue;
    if (clip.type !== 'scene') throw Error(`片段 ${input.clipId} 不是动态场景（iframe）`);
    if (t.locked) throw Error(`轨道 ${t.id} 已锁定，禁止修改场景 overrides`);
    const next = input.replace ? [...input.overrides] : [...(clip.overrides ?? [])];
    if (!input.replace) {
      for (const ov of input.overrides) {
        const idx = ov.at ? next.findIndex((x) => x.at === ov.at) : -1;
        if (idx >= 0) next[idx] = { ...next[idx], ...ov };
        else next.push(ov);
      }
    }
    clip.overrides = next;
    clip.origin = 'HUMAN_EDITED';
    updatedClip = { trackId: t.id, clipId: clip.id, src: clip.src, overrides: next };
    break;
  }
  if (!updatedClip) throw Error(`未找到场景片段：${input.clipId}`);
  const saved = await v.store.saveProject(v.id, doc, {
    source: 'human',
    action: 'scene.update_overrides',
    summary: `更新场景 ${input.clipId} overrides（不改动原始 HTML）`,
  });
  return { ...updatedClip, projectRevision: saved.revision };
}

export async function previewSceneFrame(
  v: Vault,
  input: { scenePath: string; timeSec: number; width?: number; height?: number; overrides?: ClipOverride[] },
) {
  const rel = assertSafeSceneRelPath(input.scenePath);
  const abs = v.store.resolveSafeProjectFile(v.id, rel);
  if (!fs.existsSync(abs)) throw Error(`场景文件不存在：${rel}`);
  const outRel = `.vlogcut/scene-previews/${shortId('pf', rel, input.timeSec, input.overrides ?? [])}.png`;
  const outAbs = v.store.resolveSafeProjectFile(v.id, outRel);
  const renderer = new HeadlessSceneRenderer();
  try {
    const res = await renderer.rasterizeFrame({
      htmlPath: abs,
      outputPath: outAbs,
      timeSec: input.timeSec,
      width: input.width ?? 640,
      height: input.height ?? 360,
      overrides: input.overrides,
    });
    return {
      scenePath: rel,
      previewPath: outRel,
      timeSec: res.timeSec,
      usedBrowser: res.usedBrowser,
      note: res.usedBrowser ? '确定性单帧预览（保留原 HTML 可编辑性）' : '无浏览器环境占位帧，非真实浏览器渲染',
    };
  } finally {
    renderer.dispose();
  }
}
