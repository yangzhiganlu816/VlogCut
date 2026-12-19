import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createEmptyProject, defaultClipForDoc, updateTrack } from '@vlogcut/core';
import { getFfmpegPath, runMedia } from '@vlogcut/media';
import { ProjectStore, startStudioServer } from '@vlogcut/server';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('VC-310-A MCP stdio (headless & live-studio): 12工具不变、按需发现 inspect/selects 并保持时间轴只读', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310a-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  try {
    store.createProject({ id: 'mcp310', name: 'MCP 310-A 隔离工程' });
    const assetsDir = path.join(dir, 'mcp310', 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=3',
      '-c:v', 'libx264', '-an', path.join(assetsDir, 'silent_broll.mp4'),
    ]);
    let doc = createEmptyProject('mcp310', 'MCP 310-A 隔离工程', 320, 240, 15);
    doc.tracks[0].clips.push(
      defaultClipForDoc(doc, {
        id: 'keep_locked',
        type: 'video',
        src: 'assets/silent_broll.mp4',
        at: 0,
        inPoint: 0,
        outPoint: 2,
        duration: 2,
      }),
    );
    doc = updateTrack(doc, doc.tracks[0].id, { locked: true }).project;
    await store.saveProject('mcp310', doc, { source: 'human', action: 'init', summary: 'init' });
    const filmPath = path.join(dir, 'mcp310', 'film.html');
    const beforeFilmHash = sha256(filmPath);

    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');

    // 1. Headless stdio verification
    const clientHeadless = new Client({ name: 'vc310a-headless', version: '1' }, { capabilities: {} });
    const transportHeadless = new StdioClientTransport({
      command: process.execPath,
      args: [mcpEntry],
      env: {
        ...process.env,
        VLOGCUT_PROJECTS_DIR: dir,
        VLOGCUT_HEADLESS: '1',
      },
    });
    await clientHeadless.connect(transportHeadless);
    try {
      const human = await clientHeadless.callTool({name:'vlog_write',arguments:{op:'selects.human_update',args:{projectId:'mcp310',selectId:'bad',humanDecision:'keep'}}});
      assert.equal(human.isError,true);
      const toolsRes = await clientHeadless.listTools();
      assert.equal(toolsRes.tools.length, 12, 'default MCP tools must stay <= 12');

      const disc = await clientHeadless.callTool({
        name: 'vlog_discover_tools',
        arguments: { operationNames: ['inspect.report', 'selects.get', 'selects.submit'] },
      });
      const schemas = JSON.parse((disc.content as Array<{ text: string }>)[0].text) as Array<{ op: string }>;
      assert.deepEqual(
        schemas.map((s) => s.op),
        ['inspect.report', 'selects.get', 'selects.submit'],
      );

      const startRes = await clientHeadless.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'director.start',
          args: {
            projectId: 'mcp310',
            workflowMode: 'INSPECT_ONLY',
            brief: { topic: '只做素材初检不动时间轴', targetDurationSec: 15 },
            autoIndex: true,
          },
        },
      });
      const startJson = JSON.parse((startRes.content as Array<{ text: string }>)[0].text) as {
        next: { allowedActions: string[] };
      };
      assert.ok(!startJson.next.allowedActions.includes('story.create'));

      const reportRes = await clientHeadless.callTool({
        name: 'vlog_read',
        arguments: { op: 'inspect.report', args: { projectId: 'mcp310' } },
      });
      const reportJson = JSON.parse((reportRes.content as Array<{ text: string }>)[0].text) as {
        mode: string;
        timelineUntouched: boolean;
        assets: Array<{ assetId: string; audioInspected: string }>;
        candidates: Array<{ shotId: string; audioVerified: string }>;
      };
      assert.equal(reportJson.mode, 'INSPECT_ONLY');
      assert.equal(reportJson.timelineUntouched, true);
      assert.equal(reportJson.assets[0].audioInspected, 'not_applicable');
      assert.equal(reportJson.candidates[0].audioVerified, 'not_applicable');
    } finally {
      await clientHeadless.close();
    }

    // 2. Live-Studio stdio verification
    store.closeAllWatchers();
    const srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const clientLive = new Client({ name: 'vc310a-live', version: '1' }, { capabilities: {} });
    const transportLive = new StdioClientTransport({
      command: process.execPath,
      args: [mcpEntry],
      env: {
        ...process.env,
        VLOGCUT_PROJECTS_DIR: dir,
        VLOGCUT_STUDIO_URL: srv.url,
        VLOGCUT_HEADLESS: '0',
      },
    });
    await clientLive.connect(transportLive);
    try {
      const forbidden = await clientLive.callTool({name:'vlog_write',arguments:{op:'selects.human_update',args:{projectId:'mcp310',selectId:'bad',humanDecision:'exclude'}}});
      assert.equal(forbidden.isError,true);
      const lp = await clientLive.callTool({ name: 'vlog_list_projects', arguments: {} });
      const lpJson = JSON.parse((lp.content as Array<{ text: string }>)[0].text) as { mode: string };
      assert.equal(lpJson.mode, 'live-studio');

      const inspectLive = await clientLive.callTool({
        name: 'vlog_read',
        arguments: { op: 'inspect.report', args: { projectId: 'mcp310' } },
      });
      const inspectJson = JSON.parse((inspectLive.content as Array<{ text: string }>)[0].text) as {
        libraryRevision: string;
        candidates: Array<{ shotId: string; assetId: string }>;
      };
      const shot = inspectJson.candidates[0];
      assert.ok(shot, 'inspect.report must return candidate shot');
      const evRes = await clientLive.callTool({
        name: 'vlog_read',
        arguments: { op: 'vision.evidence', args: { projectId: 'mcp310', shotId: shot.shotId, tier: 1 } },
      });
      const evJson = JSON.parse((evRes.content as Array<{ text: string }>)[0].text) as {
        frames: Array<{ id: string }>;
      };
      await clientLive.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'evidence.ack',
          args: {
            projectId: 'mcp310',
            acks: [{ evidenceId: evJson.frames[0].id, verified: true, visibleRange: { startMs: 0, endMs: 3000 } }],
          },
        },
      });
      const subRes = await clientLive.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'selects.submit',
          args: {
            projectId: 'mcp310',
            expectedLibraryRevision: inspectJson.libraryRevision,
            items: [
              {
                selectId: 'sel_live_1',
                assetId: shot.assetId,
                shotId: shot.shotId,
                // Includes the single confirmed contact-sheet frame at ~167ms.
                startMs: 0,
                endMs: 3000,
                padBeforeMs: 150,
                padAfterMs: 200,
                takeRole: 'broll',
                eventGroup: '无音轨空镜',
                evidenceIds: [evJson.frames[0].id],
                aestheticNote: '测试图画面稳定可用',
                verified: true,
              },
              {
                selectId: 'sel_live_negative',
                assetId: shot.assetId,
                shotId: shot.shotId,
                // Excludes the only confirmed sampled frame at ~167ms.
                startMs: 300,
                endMs: 2500,
                padBeforeMs: 0,
                padAfterMs: 0,
                takeRole: 'broll',
                eventGroup: '无音轨空镜',
                evidenceIds: [evJson.frames[0].id],
                aestheticNote: '不应采信的抽样外备注',
              },
            ],
          },
        },
      });
      const subJson = JSON.parse((subRes.content as Array<{ text: string }>)[0].text) as {
        timelineUntouched: boolean;
        items: Array<{ selectId: string; verificationState: string; audioVerified: string; aestheticNote?: string }>;
      };
      assert.equal(subJson.timelineUntouched, true);
      // One confirmed sampled frame cannot verify the whole action.
      const sampled = subJson.items.find((i) => i.selectId === 'sel_live_1')!;
      const negative = subJson.items.find((i) => i.selectId === 'sel_live_negative')!;
      assert.equal(sampled.verificationState, 'SAMPLED');
      assert.equal(sampled.audioVerified, 'not_applicable');
      // The negative range misses the single confirmed sample and stays UNVERIFIED.
      assert.equal(negative.verificationState, 'UNVERIFIED');
      assert.equal(negative.audioVerified, 'not_applicable');
      assert.equal(negative.aestheticNote, undefined);
      const readSelects = () => clientLive.callTool({
        name: 'vlog_read', arguments: { op: 'selects.get', args: { projectId: 'mcp310' } },
      });
      const beforeReplace = (await readSelects()).content;
      const { selectsRevision, libraryRevision } = JSON.parse((beforeReplace as Array<{ text: string }>)[0].text) as {
        selectsRevision: string; libraryRevision: string;
      };
      const alias = await clientLive.callTool({
        name: 'vlog_write', arguments: { op: 'selects.submit', args: {
          projectId: 'mcp310', replace: true, expectedSelectsRevision: selectsRevision,
          expectedLibraryRevision: libraryRevision, idempotencyKey: 'repeat-alias',
          items: [
            { selectId: 'alias', assetId: shot.assetId, shotId: shot.shotId, startMs: 0, endMs: 3000 },
            { selectId: 'alias', assetId: shot.assetId, shotId: shot.shotId, startMs: 500, endMs: 800 },
          ],
        } },
      });
      assert.equal(alias.isError, true);
      assert.match((alias.content as Array<{ text: string }>)[0].text, /同一批次存在重复 selectId/);
      assert.deepEqual((await readSelects()).content, beforeReplace);
      assert.equal(sha256(filmPath), beforeFilmHash, 'live-studio SELECTS must leave film.html untouched');
    } finally {
      await clientLive.close();
      await srv.close();
    }
  } finally {
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
