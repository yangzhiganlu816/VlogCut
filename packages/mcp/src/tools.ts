import {operations} from '@vlogcut/server';
import fs from 'node:fs';
import { ToolCatalog, pageFields } from './catalog.js';
import { paginateWithSoftGuard } from '@vlogcut/core/token-optimizer';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  FILTER_PRESETS,
  generateVlogBlueprint,
  getProjectDuration,
  SFX_CATALOG,
  SHOTCRAFT_CARDS,
  TEXT_PRESETS,
  VLOG_DURATION_TIERS,
  VLOG_GENRE_PROFILES,
  type ShotbookItem,
  type VlogDurationTierId,
} from '@vlogcut/core';
import type { StudioBridge } from './bridge.js';

function okJson(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data),
      },
    ],
  };
}

function errText(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `Error: ${msg}` }],
  };
}

export function registerVlogcutTools(mcp: McpServer, bridge: StudioBridge): void {
  const server = new ToolCatalog();
  server.tool(
    'vlog_list_projects',
    'Projects and Studio sync mode.',
    pageFields,
    async page => {
      try {
        const {projects,...context} = await bridge.listProjects();
        return okJson({...context,...paginateWithSoftGuard(projects,{...page,name:'projects'})});
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_create_project',
    'Create project. Width/height in pixels.',
    {
      name: z.string().describe('Project display name, e.g. "东京旅行 Vlog"'),
      id: z.string().optional().describe('Optional folder ID slug'),
      width: z.number().optional().default(1920),
      height: z.number().optional().default(1080),
      fps: z.number().optional().default(30),
    },
    async (args) => {
      try {
        const snap = await bridge.createProject(args);
        return okJson({
          projectId: snap.project.id,
          projectDir: snap.projectDir,
          filmHtmlPath: path.join(snap.projectDir, 'film.html'),
          tracks: snap.project.tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind })),
        });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_get_timeline',
    'Paged TOON clips. sinceRevision returns delta; repeat same base for nextOffset. full includes presets and original precision.',
    {
      projectId: z.string().default('demo-vlog'),
      view: z.enum(['compact','full']).default('compact'),
      knownRevision: z.string().optional(), sinceRevision:z.string().optional(),
      trackId: z.string().optional(), ...pageFields,
    },
    async ({ projectId, view, ...query }) => {
      try {
        if (view==='compact') return okJson(await bridge.getDigest(projectId,query));
        const snap = await bridge.getProject(projectId);
        const rev = snap.revision;
        return okJson({
          revision: rev,
          projectId: snap.project.id,
          name: snap.project.name,
          width: snap.project.width,
          height: snap.project.height,
          fps: snap.project.fps,
          duration: getProjectDuration(snap.project),
          projectDir: snap.projectDir,
          filmHtmlPath: path.join(snap.projectDir, 'film.html'),
          tracks: snap.project.tracks,
          openAnnotations: snap.annotations.filter((a) => a.status === 'open'),
          mediaFiles: snap.mediaFiles,
          availableFilterPresets: FILTER_PRESETS.map((f) => ({ id: f.id, name: f.name })),
          availableTextPresets: TEXT_PRESETS.map((t) => ({ id: t.id, name: t.name })),
        });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_get_annotations',
    'Read human "Point & Ask AI" annotations pinned on the video frame or timeline.',
    {
      projectId: z.string().default('demo-vlog'),
      onlyOpen: z.boolean().optional().default(true),
    },
    async ({ projectId, onlyOpen }) => {
      try {
        const snap = await bridge.getProject(projectId);
        const list = onlyOpen ? snap.annotations.filter((a) => a.status === 'open') : snap.annotations;
        return okJson({ annotations: list });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_resolve_annotation',
    'Mark a human annotation pin as resolved after completing the requested edit.',
    {
      projectId: z.string().default('demo-vlog'),
      annotationId: z.string(),
      status: z.enum(['resolved', 'open']).default('resolved'),
    },
    async ({ projectId, annotationId, status }) => {
      try {
        return okJson(await bridge.resolveAnnotation(projectId, annotationId, status));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_list_media',
    'Paged project media, including scenes and proxy status.',
    { projectId:z.string().default('demo-vlog'), ...pageFields },
    async ({ projectId,...page }) => {
      try {
        const snap = await bridge.getProject(projectId);
        return okJson(paginateWithSoftGuard(snap.mediaFiles,{...page,name:'mediaFiles'}));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_import_media',
    'Copy a local video, audio, or image file from disk into the project assets/ folder and probe its metadata.',
    {
      projectId: z.string().default('demo-vlog'),
      filePath: z.string().describe('Absolute local path to video/audio/image file'),
      targetName: z.string().optional().describe('Optional filename inside assets/'),
    },
    async ({ projectId, filePath, targetName }) => {
      try {
        return okJson(await bridge.importMedia(projectId, filePath, targetName));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_probe_media',
    'Probe duration, resolution, fps, and stream info for a project media file.',
    {
      projectId: z.string().default('demo-vlog'),
      src: z.string().describe('Project media path'),
    },
    async ({ projectId, src }) => {
      try {
        return okJson(await bridge.probeMedia(projectId, src));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_capture_frame',
    'Original PNG at seconds or timecoded JPEG grid. Returns image and timestamp map.',
    {projectId:z.string().default('demo-vlog'),src:z.string(),timeSec:z.number().nonnegative().default(0),
      mode:z.enum(['frame','contact-sheet']).default('frame'),grid:z.union([z.literal(3),z.literal(4)]).default(3)},
    async ({projectId,...query})=> {
      const info = await bridge.captureFrame(projectId,query);
      if (!/^[a-f0-9]{64}\.(png|jpg)$/.test(path.basename(info.imagePath))) throw new Error('无效的缓存图像路径');
      const bytes = await fs.promises.readFile(info.imagePath);
      const {imagePath,...meta}=info;return {content:[...okJson(meta).content,{type:'image',mimeType:info.tier===1?'image/jpeg':'image/png',data:bytes.toString('base64')}]};
    }
  );
  server.tool('vlog_perceive','Library, cuts, silence or ASR WAV.',{
    projectId:z.string().default('demo-vlog'),mode:z.enum(['library','metadata','analysis','audio']),
    src:z.string().optional().describe('Project path except library'),threshold:z.number().min(0).max(1).default(0.3),
    noiseDb:z.number().max(0).default(-32),minDuration:z.number().positive().default(0.45),transcript:z.string().optional(),...pageFields,
  },async ({projectId,...q})=>okJson(await bridge.perception(projectId,q)));

  server.tool(
    'vlog_manage_track',
    'Add, rename, mute, hide, or delete a timeline track. (AI cannot edit or unlock tracks locked by human.)',
    {
      projectId: z.string().default('demo-vlog'),
      action: z.enum(['add', 'update', 'delete']),
      trackId: z.string().optional(),
      name: z.string().optional(),
      kind: z.enum(['video', 'audio', 'text', 'overlay', 'any']).optional(),
      position: z.enum(['top', 'bottom']).optional(),
      muted: z.boolean().optional(),
      hidden: z.boolean().optional(),
    },
    async ({ projectId, action, ...rest }) => {
      try {
        const type = action === 'add' ? 'add_track' : action === 'update' ? 'update_track' : 'delete_track';
        const res = await bridge.executeOp(projectId, { type, ...rest });
        return okJson({ summary: res.summary, mode: res.mode, revision: res.snapshot.revision });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_add_clip',
    'Add a video, audio, image, scene, text, or subtitle clip onto a timeline track.',
    {
      projectId: z.string().default('demo-vlog'),
      trackId: z.string().optional(),
      clipType: z.enum(['video', 'audio', 'image', 'scene', 'text', 'subtitle', 'adjustment']),
      name: z.string().optional(),
      src: z.string().optional().describe('Relative path like assets/vlog_clip_1.mp4 or scenes/intro.html'),
      at: z.number().optional().default(0).describe('Timeline start time in seconds'),
      inPoint: z.number().optional().default(0),
      outPoint: z.number().optional(),
      duration: z.number().optional(),
      speed: z.number().optional().default(1),
      volume: z.number().optional().default(1),
      avoidOverlap: z.boolean().optional().default(true),
      textContent: z.string().optional(),
      textPresetId: z.string().optional(),
    },
    async ({ projectId, textContent, textPresetId, ...rest }) => {
      try {
        const textPreset = TEXT_PRESETS.find((p) => p.id === textPresetId) ?? TEXT_PRESETS[0];
        const payload: Record<string, unknown> = {
          type: 'add_clip',
          ...rest,
        };
        if (textContent !== undefined) {
          payload.text = { ...textPreset.style, content: textContent };
        }
        const res = await bridge.executeOp(projectId, payload as { type: string });
        return okJson({ summary: res.summary, mode: res.mode, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_update_clip',
    'Update clip timing (at, inPoint, outPoint), speed, volume, fades, transform (left, top, width, height, rotate), or text content.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      patch: z.record(z.unknown()).describe('Partial clip fields, e.g. { at: 2.5, speed: 1.25, volume: 0.6 }'),
    },
    async ({ projectId, clipId, patch }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'update_clip', clipId, patch });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_split_clip',
    'Split an existing clip into two clips at a timeline timestamp (in seconds).',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      atTime: z.number().describe('Timeline timestamp in seconds where the split occurs'),
    },
    async ({ projectId, clipId, atTime }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'split_clip', clipId, atTime });
        return okJson({ summary: res.summary, mode: res.mode, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_delete_clip',
    'Delete a clip from the timeline, optionally ripple-closing the gap for subsequent clips on the same track.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      ripple: z.boolean().optional().default(true),
    },
    async ({ projectId, clipId, ripple }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'delete_clip', clipId, ripple });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_detect_silences',
    'Analyze a video/audio file for silent pauses (气口) without modifying the timeline.',
    {
      projectId: z.string().default('demo-vlog'),
      src: z.string(),
      noiseDb: z.number().optional().default(-32),
      minDuration: z.number().optional().default(0.45),
    },
    async ({ projectId, src, noiseDb, minDuration }) => {
      try {
        return okJson(await bridge.detectSilences(projectId, src, noiseDb, minDuration));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_auto_jumpcut',
    'Automatically remove silent pauses (一键去气口 / Jump-Cut) from a talking-head clip and ripple-shift subsequent clips.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      noiseDb: z.number().optional().default(-32),
      minSilence: z.number().optional().default(0.45),
      padding: z.number().optional().default(0.08),
      ripple: z.boolean().optional().default(true),
    },
    async ({ projectId, clipId, noiseDb, minSilence, padding, ripple }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'auto_jumpcut',
          clipId,
          noiseDb,
          minSilence,
          padding,
          ripple,
        });
        return okJson({ summary: res.summary, mode: res.mode, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_add_subtitles',
    'Batch add timed subtitles to the timeline using either structured items or an SRT string.',
    {
      projectId: z.string().default('demo-vlog'),
      items: z
        .array(
          z.object({
            start: z.number(),
            end: z.number(),
            text: z.string(),
          })
        )
        .optional(),
      srt: z.string().optional().describe('Raw SRT subtitle text'),
      stylePresetId: z
        .string()
        .optional()
        .default('vlog-yellow-sub')
        .describe('Preset ID: vlog-yellow-sub | vlog-white-sub | vlog-title-hero | vlog-location-pill | vlog-chapter'),
      trackId: z.string().optional(),
    },
    async ({ projectId, items, srt, stylePresetId, trackId }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'add_subtitles',
          items,
          srt,
          stylePresetId,
          trackId,
        });
        return okJson({ summary: res.summary, mode: res.mode, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_create_scene_card',
    'Create an OpenFilm-compatible animated HTML scene page (window.film.frame(t)) in scenes/ and place it on the timeline.',
    {
      projectId: z.string().default('demo-vlog'),
      template: z
        .enum([
          'vlog-intro',
          'chapter-card',
          'location-badge',
          'kinetic-quote',
          'ruler-progress',
          'terminal-typer',
          'hand-circle-callout',
          'apple-kinetic-title',
          'metric-counter',
          'split-reveal-card',
          'collage-broll',
          'polaroid-frame',
          'film-35mm-frame',
          'rec-timecode-hud',
          'xhs-editorial-title',
        ])
        .default('vlog-intro'),
      title: z.string().default('WEEKEND VLOG'),
      subtitle: z.string().default('记录生活中的闪光时刻'),
      accentColor: z.string().optional().default('#00e0c6'),
      at: z.number().optional().default(0),
      duration: z.number().optional().default(3.0),
      fileName: z.string().optional(),
      trackId: z.string().optional(),
      customHtml: z.string().optional().describe('Optional full custom HTML implementing window.film.frame(t)'),
    },
    async ({ projectId, ...rest }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'create_scene_card', ...rest });
        return okJson({ summary: res.summary, mode: res.mode, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_apply_color_preset',
    'Apply a Jianying-style color grading filter preset to a video or image clip.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      presetId: z
        .enum(['original', 'japanese-fresh', 'film-vintage', 'teal-orange', 'food-warm', 'black-gold', 'bw-doc'])
        .describe('Filter preset ID'),
    },
    async ({ projectId, clipId, presetId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'apply_color_preset', clipId, presetId });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_batch_edit',
    'Preview dryRun; commit expectedRevision. Times in seconds.',
    {
      projectId: z.string().default('demo-vlog'),
      ops: z.array(z.object({op:z.enum(['add_track','update_track','delete_track','add_clip','update_clip','split_clip','delete_clip','add_subtitles','apply_color_preset','apply_lut','speed_ramp','add_adjustment'])}).passthrough()).min(1).max(500),
      dryRun: z.boolean().default(false),
      expectedRevision: z.string().optional(),
    },
    async ({ projectId, ops, dryRun, expectedRevision }) => {
      assertMusic(ops);
      try {
        const res = await bridge.executeOp(projectId, { type: 'batch_edit', ops, dryRun, expectedRevision });
        return okJson({ revision: res.snapshot.revision, dryRun, changes: res.extra, count: ops.length, mode: res.mode, summary: res.summary });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_undo',
    'Undo the most recent timeline edit on a project.',
    {
      projectId: z.string().default('demo-vlog'),
    },
    async ({ projectId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'undo' });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_render_video',
    'Export MP4 with mixed audio and subtitles. Optional range, encoder, CRF, loudness.',
    {
      projectId: z.string().default('demo-vlog'),
      outputPath: z.string().optional().describe('Optional relative/absolute output MP4 path'),
      width: z.number().optional(),
      height: z.number().optional(),
      fps: z.number().optional(),
      crf: z.number().optional().default(20),
      loudnessTarget: z
        .enum(['none', 'youtube-14', 'podcast-16', 'broadcast-23'])
        .optional()
        .default('none')
        .describe('EBU R128 loudness normalization target (-14 LUFS for YouTube/Bilibili, -16 for podcasts)'),
      useInOutRange: z.boolean().optional().default(false),
      encoder: z
        .enum(['auto', 'h264_nvenc', 'hevc_nvenc', 'h264_amf', 'h264_qsv', 'h264_videotoolbox', 'libx264'])
        .optional()
        .default('auto')
        .describe('auto selects available hardware or CPU.'),
    },
    async ({ projectId, ...opts }) => {
      try {
        const result = await bridge.renderProject(projectId, opts);
        return okJson(result);
      } catch (e) {
        return errText(e);
      }
    }
  );

  // --- Editroom, HyperFrames, Vibe-Motion, Shotcraft, Collage-Broll & SeeCut Tools (22 -> 44 tools) ---

  server.tool(
    'vlog_redo',
    'Redo the most recently undone timeline edit.',
    { projectId: z.string().default('demo-vlog') },
    async ({ projectId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'redo' });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_set_ai_cursor',
    'Move the live AI Agent cursor badge on the Studio timeline so the human creator sees where the AI is working.',
    {
      projectId: z.string().default('demo-vlog'),
      time: z.number().describe('Timeline timestamp in seconds'),
      label: z.string().default('AI 正在剪辑中...'),
    },
    async ({ projectId, time, label }) => {
      try {
        return okJson(await bridge.setAiCursor(projectId, time, label));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_seek_playhead',
    'Move the Studio preview playhead to a specific timestamp.',
    {
      projectId: z.string().default('demo-vlog'),
      time: z.number(),
    },
    async ({ projectId, time }) => {
      try {
        return okJson(await bridge.seekPlayhead(projectId, time));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_add_marker',
    'Add a colored marker flag onto the timeline ruler.',
    {
      projectId: z.string().default('demo-vlog'),
      time: z.number(),
      label: z.string(),
      color: z.string().optional().default('#f59e0b'),
    },
    async ({ projectId, time, label, color }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'add_marker', time, label, color });
        return okJson({ summary: res.summary, markers: res.snapshot.project.markers });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_delete_marker',
    'Delete a timeline marker by ID.',
    {
      projectId: z.string().default('demo-vlog'),
      markerId: z.string(),
    },
    async ({ projectId, markerId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'delete_marker', markerId });
        return okJson({ summary: res.summary, markers: res.snapshot.project.markers });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_set_inout_range',
    'Set or clear the timeline In/Out export range.',
    {
      projectId: z.string().default('demo-vlog'),
      inPoint: z.number().optional(),
      outPoint: z.number().optional(),
      clear: z.boolean().optional().default(false),
    },
    async ({ projectId, inPoint, outPoint, clear }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'set_inout_range', inPoint, outPoint, clear });
        return okJson({ summary: res.summary, inOutRange: res.snapshot.project.inOutRange });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_close_gaps',
    'Remove empty gaps between clips on a track (or all video tracks).',
    {
      projectId: z.string().default('demo-vlog'),
      trackId: z.string().optional(),
    },
    async ({ projectId, trackId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'close_gaps', trackId });
        return okJson({ summary: res.summary });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_duplicate_clip',
    'Duplicate an existing clip immediately after itself on the same track.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
    },
    async ({ projectId, clipId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'duplicate_clip', clipId });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_detach_audio',
    'Detach audio from a video clip into an independent MP3 clip on the audio track (mutes the video clip).',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
    },
    async ({ projectId, clipId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'detach_audio', clipId });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_freeze_frame',
    'Extract a still frame at atTime from a video clip and insert a freeze-frame image clip.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      atTime: z.number(),
      duration: z.number().optional().default(2.5),
      trackId: z.string().optional(),
    },
    async ({ projectId, clipId, atTime, duration, trackId }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'freeze_frame',
          clipId,
          atTime,
          duration,
          trackId,
        });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_copy_paste_grade',
    'Copy color grading parameters from one clip onto multiple target clips.',
    {
      projectId: z.string().default('demo-vlog'),
      sourceClipId: z.string(),
      targetClipIds: z.array(z.string()).min(1),
    },
    async ({ projectId, sourceClipId, targetClipIds }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'copy_grade',
          sourceClipId,
          targetClipIds,
        });
        return okJson({ summary: res.summary });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_reframe_project',
    'Smartly reframe the project canvas (e.g. 16:9 -> 9:16 vertical Douyin/Reels) and adapt video/subtitle layout.',
    {
      projectId: z.string().default('demo-vlog'),
      width: z.number().default(1080),
      height: z.number().default(1920),
    },
    async ({ projectId, width, height }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'reframe_project', width, height });
        return okJson({ summary: res.summary, width, height });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_set_audio_eq',
    'Apply an Editroom-style audio EQ preset (clear-voice, bgm-duck, podcast, warm-bass, flat) to a clip.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      audioEq: z.enum(['flat', 'clear-voice', 'voice-denoise', 'auto-duck', 'bgm-duck', 'podcast', 'warm-bass']),
    },
    async ({ projectId, clipId, audioEq }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'update_clip',
          clipId,
          patch: { audioEq },
        });
        return okJson({ summary: res.summary });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_detect_beats',
    'Detect music BPM and beat timestamps from an audio or video file in the project.',
    {
      projectId: z.string().default('demo-vlog'),
      src: z.string(),
      minInterval: z.number().optional().default(0.35),
      sensitivity: z.number().optional().default(1.32),
    },
    async ({ projectId, src, minInterval, sensitivity }) => {
      try {
        return okJson(await bridge.detectBeats(projectId, src, minInterval, sensitivity));
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_cut_to_beat',
    'Automatically split a video clip along detected musical beat timestamps (Cut-to-the-Beat).',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      audioSrc: z.string().optional().describe('Optional audio path; defaults to first audio clip on timeline'),
      minInterval: z.number().optional().default(0.45),
    },
    async ({ projectId, clipId, audioSrc, minInterval }) => {
      try {
        const res = await bridge.executeOp(projectId, {
          type: 'cut_to_beat',
          clipId,
          audioSrc,
          minInterval,
        });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_list_sfx',
    'List all built-in procedural Vlog sound effects (whoosh, pop, shutter, ding, glitch, riser).',
    {},
    async () => okJson({ sfxCatalog: SFX_CATALOG })
  );

  server.tool(
    'vlog_add_sfx',
    'Synthesize and insert a crisp procedural Vlog SFX onto the audio track at timestamp `at`.',
    {
      projectId: z.string().default('demo-vlog'),
      sfxId: z.enum(['whoosh', 'pop', 'shutter', 'ding', 'glitch', 'riser']),
      at: z.number().default(0),
      volume: z.number().optional().default(0.85),
      trackId: z.string().optional(),
    },
    async ({ projectId, sfxId, at, volume, trackId }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'add_sfx', sfxId, at, volume, trackId });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_list_shotcards',
    'Browse the 24 Shotcraft & MotionFace motion cards categorized for Vlog hooks, SeeCut talking-head, Collage B-Roll, and Product Launches.',
    {
      category: z.enum([...new Set(SHOTCRAFT_CARDS.map(c=>c.category))] as [string,...string[]]).optional(),
    },
    async ({ category }) => {
      const cards = category ? SHOTCRAFT_CARDS.filter((c) => c.category === category) : SHOTCRAFT_CARDS;
      return okJson({ count: cards.length, cards });
    }
  );

  server.tool(
    'vlog_apply_shotcard',
    'Apply a Shotcraft motion card onto the timeline at `at`, optionally pairing its recommended SFX.',
    {
      projectId: z.string().default('demo-vlog'),
      cardId: z.string(),
      at: z.number().default(0),
      title: z.string().optional(),
      subtitle: z.string().optional(),
      duration: z.number().optional(),
      withSfx: z.boolean().optional().default(true),
      trackId: z.string().optional(),
    },
    async ({ projectId, ...rest }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'apply_shotcard', ...rest });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_apply_pip_layout',
    'SeeCut portrait scheduling: switch a talking-head clip between fullscreen and rounded corner Picture-in-Picture (PiP).',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      mode: z.enum(['fullscreen', 'pip-bottom-right', 'pip-bottom-left', 'pip-top-right']),
    },
    async ({ projectId, clipId, mode }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'apply_pip_layout', clipId, mode });
        return okJson({ summary: res.summary });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_generate_collage_broll',
    'Generate a gbro-collage-broll style editorial halftone paper-collage stop-motion B-Roll HTML scene and insert it on the timeline.',
    {
      projectId: z.string().default('demo-vlog'),
      title: z.string().describe('Core visual metaphor headline'),
      subtitle: z.string().optional().default('HALFTONE PAPER COLLAGE'),
      bgColor: z.string().optional().default('#5b21b6'),
      elements: z.array(z.string()).optional().describe('Up to 4 collage cutout card labels'),
      at: z.number().default(0),
      duration: z.number().optional().default(4.5),
      trackId: z.string().optional(),
    },
    async ({ projectId, ...rest }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'generate_collage_broll', ...rest });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_manage_shotbook',
    'Read, create, or update the SeeCut Shotbook & 3-Gate Approval storyboard ledger (gate1-metaphor -> gate2-still -> gate3-approved -> applied).',
    {
      projectId: z.string().default('demo-vlog'),
      action: z.enum(['get', 'save', 'update_item']),
      items: z.array(z.record(z.unknown())).optional(),
      itemId: z.string().optional(),
      patch: z.record(z.unknown()).optional(),
    },
    async ({ projectId, action, items, itemId, patch }) => {
      try {
        if (action === 'get') {
          return okJson({ shotbook: await bridge.getShotbook(projectId) });
        }
        if (action === 'save') {
          const saved = await bridge.saveShotbook(projectId, (items ?? []) as unknown as ShotbookItem[]);
          return okJson({ shotbook: saved });
        }
        if (!itemId) throw new Error('itemId is required for update_item');
        const updated = await bridge.updateShotbookItem(projectId, itemId, (patch ?? {}) as Partial<ShotbookItem>);
        return okJson({ item: updated });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_record_qa_review',
    'Record or list SeeCut "See -> Cut -> Loop" visual QA reviews and pairwise version comparisons.',
    {
      projectId: z.string().default('demo-vlog'),
      action: z.enum(['list', 'add']).default('add'),
      version: z.number().optional().default(1),
      reviewer: z.string().optional().default('antigravity'),
      hardFlaws: z.array(z.string()).optional().default([]),
      comparedWithVersion: z.number().optional(),
      winner: z.enum(['current', 'previous']).optional(),
      scoreNotes: z.string().optional().default('节奏紧凑，字幕清晰'),
      passed: z.boolean().optional().default(true),
    },
    async ({ projectId, action, ...entry }) => {
      try {
        if (action === 'list') {
          return okJson({ qaReviews: await bridge.getQaReviews(projectId) });
        }
        const saved = await bridge.addQaReview(projectId, entry);
        return okJson({ qaReview: saved });
      } catch (e) {
        return errText(e);
      }
    }
  );

  // --- Vlog Specialization & RTX GPU Capabilities (44 -> 48 tools) ---

  server.tool(
    'vlog_get_gpu_info',
    'Inspect detected GPU hardware (e.g. RTX 3070), VRAM, driver, and available NVENC/CPU video encoders.',
    {},
    async () => {
      try {
        return okJson(await bridge.getGpuInfo());
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_list_vlog_profiles',
    'List available Vlog genres and duration tiers.',
    {},
    async () => okJson({ genres: VLOG_GENRE_PROFILES, durationTiers: VLOG_DURATION_TIERS })
  );

  server.tool(
    'vlog_apply_vlog_profile',
    'Apply a specialized Vlog genre + duration tier (auto-reframes aspect ratio, sets fps, applies color filter, voice/BGM EQ, chapter markers, and generates a matching Shotbook blueprint).',
    {
      projectId: z.string().default('demo-vlog'),
      genreId: z.enum(VLOG_GENRE_PROFILES.map(g => g.id) as [string, ...string[]])
        .default('travel-cinematic'),
      durationTier: z.enum(['short', 'medium', 'long']).default('medium'),
      topic: z.string().optional(),
      targetSeconds: z.number().optional(),
      generateBlueprint: z.boolean().optional().default(true),
    },
    async ({ projectId, ...rest }) => {
      try {
        const res = await bridge.executeOp(projectId, { type: 'apply_vlog_profile', ...rest });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_plan_vlog_blueprint',
    'Generate and save a tailored Vlog Shotbook storyboard plan based on genre, duration tier, target length in seconds, and topic.',
    {
      projectId: z.string().default('demo-vlog'),
      genreId: z.string().default('daily-lifestyle'),
      durationTier: z.enum(['short', 'medium', 'long']).default('short'),
      targetSeconds: z.number().default(45),
      topic: z.string().default('周末日常 Vlog'),
      saveToProject: z.boolean().optional().default(true),
    },
    async ({ projectId, genreId, durationTier, targetSeconds, topic, saveToProject }) => {
      try {
        const blueprint = generateVlogBlueprint(
          genreId,
          durationTier as VlogDurationTierId,
          targetSeconds,
          topic
        );
        if (saveToProject) {
          await bridge.saveShotbook(projectId, blueprint);
        }
        return okJson({ count: blueprint.length, blueprint });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_set_keyframe',
    'Add, update, or delete a cubic-bezier animation keyframe (scale, position left/top, rotate, opacity, easing curve) on any video, image, text, or scene clip.',
    {
      projectId: z.string().default('demo-vlog'),
      clipId: z.string(),
      action: z.enum(['upsert', 'delete', 'clear']).default('upsert'),
      keyframeId: z.string().optional(),
      time: z.number().optional().describe('Local time in seconds relative to clip.at (0..clip.duration)'),
      scale: z.number().optional().describe('Scale multiplier centered on clip (e.g. 1.0 = 100%, 1.15 = 115% zoom)'),
      left: z.number().optional(),
      top: z.number().optional(),
      rotate: z.number().optional(),
      opacity: z.number().optional(),
      easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'cubic-bezier', 'hold']).optional(),
      bezier: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    },
    async ({ projectId, clipId, action, keyframeId, ...rest }) => {
      try {
        if (action === 'delete' || action === 'clear') {
          const res = await bridge.executeOp(projectId, {
            type: 'delete_keyframe',
            clipId,
            keyframeId: action === 'clear' ? '*' : keyframeId ?? '*',
          });
          return okJson({ summary: res.summary });
        }
        const res = await bridge.executeOp(projectId, {
          type: 'upsert_keyframe',
          clipId,
          id: keyframeId,
          ...rest,
        });
        return okJson({ summary: res.summary, extra: res.extra });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_manage_proxies',
    'Inspect or generate low-bitrate 540p NVENC preview proxies for high-bitrate / 4K multi-track editing (exports always use original full-res footage).',
    {
      projectId: z.string().default('demo-vlog'),
      action: z.enum(['status', 'generate']).default('status'),
      force: z.boolean().optional().default(false),
    },
    async ({ projectId, action, force }) => {
      try {
        if (action === 'generate') {
          const res = await bridge.generateProxies(projectId, force);
          return okJson(res);
        }
        const snap = await bridge.getProject(projectId);
        const videos = snap.mediaFiles
          .filter((m) => m.kind === 'video')
          .map((m) => ({
            relativePath: m.relativePath,
            resolution: m.width && m.height ? `${m.width}x${m.height}` : undefined,
            proxyStatus: m.proxyStatus ?? 'none',
            proxyPath: m.proxyPath,
          }));
        return okJson({ videoCount: videos.length, videos });
      } catch (e) {
        return errText(e);
      }
    }
  );

  server.tool(
    'vlog_manage_luts',
    'List built-in/imported .cube 3D LUTs, import a local .cube file, apply a 3D LUT to a clip, or toggle/set film grain (matches Studio preview and RTX 3070 MP4 export).',
    {
      projectId: z.string().default('demo-vlog'),
      action: z.enum(['list', 'import', 'apply', 'clear']).default('list'),
      filePath: z.string().optional().describe('Local path to a .cube 3D LUT file (for import)'),
      clipId: z.string().optional().describe('Target video/image clip ID (for apply/clear)'),
      lutPath: z.string().optional().describe('Project-relative .cube path, e.g. luts/fuji_classic_nc.cube'),
      lutIntensity: z.number().min(0).max(1).optional().describe('LUT blend strength 0..1'),
      grain: z.number().min(0).max(1).optional().describe('Film grain intensity 0..1 (0 = off)'),
    },
    async ({ projectId, action, filePath, clipId, lutPath, lutIntensity, grain }) => {
      try {
        if (action === 'list') {
          const luts = await bridge.listLuts(projectId);
          return okJson({ luts });
        }
        if (action === 'import') {
          if (!filePath) throw new Error('filePath is required for action="import".');
          const lut = await bridge.importLut(projectId, filePath);
          return okJson({ lut, summary: `已导入 3D LUT: ${lut.relativePath}` });
        }
        if (!clipId) throw new Error('clipId is required for action="apply" or "clear".');
        const res = await bridge.executeOp(projectId, {
          type: 'apply_lut',
          clipId,
          lutPath: action === 'clear' ? '' : lutPath,
          lutIntensity,
          grain,
        });
        return okJson({ summary: res.summary, mode: res.mode });
      } catch (e) {
        return errText(e);
      }
    }
  );
  const safeCacheImg = /^\.vlogcut\/cache\/[a-zA-Z0-9_-]+\/[a-f0-9]{64}\.(jpg|png)$/;
  const attachImage = async (
    projectId: string,
    relPath: unknown,
    blocks: Array<{ type: 'image'; mimeType: string; data: string }>,
  ) => {
    if (typeof relPath !== 'string' || !safeCacheImg.test(relPath)) return false;
    const bytes = await bridge.evidenceBytes(projectId, relPath);
    blocks.push({
      type: 'image',
      mimeType: relPath.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
      data: bytes.toString('base64'),
    });
    return true;
  };
  for (const [op, d] of operations) {
    server.tool(op, d.description, { ...d.shape, projectId: z.string().regex(/^[\w-]+$/) }, async ({ projectId, ...args }) => {
      const value = await bridge.intelligence(projectId, op, args);
      if (!value || typeof value !== 'object') return okJson(value);
      const data = { ...value } as Record<string, unknown>;
      if (data.format === 'toon') delete data.rows;
      const images: Array<{ type: 'image'; mimeType: string; data: string }> = [];
      if (
        ['vision.evidence', 'evidence.cut', 'evidence.motion', 'evidence.observe', 'review.contact_sheet', 'review.inspect_frame'].includes(
          op,
        ) &&
        (await attachImage(projectId, data.image, images))
      ) {
        delete data.image;
      }
      if (op === 'review.prepare') await attachImage(projectId, data.contactSheetPath, images);
      if (op === 'review.inspect_cut') {
        await attachImage(projectId, data.beforeImage, images);
        await attachImage(projectId, data.afterImage, images);
      }
      if (op === 'evidence.batch' && Array.isArray(data.items)) {
        for (const item of data.items.slice(0, 6)) {
          if (item && typeof item === 'object') {
            await attachImage(projectId, (item as Record<string, unknown>).image, images);
          }
        }
      }
      if (op === 'qa.inspect' && Array.isArray(data.frames)) {
        for (const f of data.frames.slice(0, 4)) {
          if (f && typeof f === 'object') {
            await attachImage(projectId, (f as Record<string, unknown>).image, images);
          }
        }
      }
      if (images.length) {
        return { content: [...okJson(data).content, ...images] };
      }
      return okJson(Array.isArray(value) ? value : data);
    });
  }
  server.expose(mcp);
}
import {assertMusic} from '@vlogcut/core/intelligence';
