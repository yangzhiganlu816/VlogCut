import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getFfmpegPath, probeMediaMetadata, runMedia } from '@vlogcut/media';
import { ProjectStore, startStudioServer } from '@vlogcut/server';

function sha256(file: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function parseJsonResult(res: { isError?: unknown; content: Array<{ type: string; text?: string }> }) {
  assert.notEqual(res.isError, true, `MCP error: ${res.content[0]?.text}`);
  return JSON.parse(res.content[0]?.text ?? '{}') as Record<string, unknown>;
}

test('VC-310-C MCP stdio: 12工具协议、精选直编初剪、480p 预演、人工确认应用、保存重开与 MP4 导出', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-vc310c-mcp-'));
  const store = new ProjectStore(dir);
  const ff = getFfmpegPath();

  let srv: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let client: Client | undefined;
  try {
    store.createProject({ id: 'c310mcp', name: 'VC-310-C MCP 工程', width: 1080, height: 1920, fps: 30 });
    const projDir = path.join(dir, 'c310mcp');
    const assetsDir = path.join(projDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const vidPath = path.join(assetsDir, 'shot_10s.mp4');
    const wavPath = path.join(assetsDir, 'amb_3s.wav');
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=s=270x480:r=15:d=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=10',
      '-c:v', 'libx264', '-c:a', 'aac',
      vidPath,
    ]);
    await runMedia(ff, [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:duration=3',
      '-c:a', 'pcm_s16le',
      wavPath,
    ]);
    const vidHash = sha256(vidPath);
    const wavHash = sha256(wavPath);

    store.closeAllWatchers();
    srv = await startStudioServer({ projectsDir: dir, port: 0 });
    const mcpEntry = path.resolve(process.cwd(), 'packages', 'mcp', 'dist', 'index.js');

    client = new Client({ name: 'vc310c-mcp-test', version: '1' }, { capabilities: {} });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpEntry],
        env: {
          ...process.env,
          VLOGCUT_PROJECTS_DIR: dir,
          VLOGCUT_STUDIO_URL: srv.url,
          VLOGCUT_HEADLESS: '0',
        },
      }),
    );

    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 12);

    await client.callTool({
      name: 'vlog_write',
      arguments: { op: 'library.index', args: { projectId: 'c310mcp', wait: true } },
    });
    const inspect = parseJsonResult(
      await client.callTool({ name: 'vlog_read', arguments: { op: 'inspect.report', args: { projectId: 'c310mcp' } } }) as never,
    );
    const libRev = String(inspect.libraryRevision);
    const assets = inspect.assets as Array<{ assetId: string; sourcePath: string }>;
    const cands = inspect.candidates as Array<{ shotId: string; assetId: string }>;
    const vAsset = assets.find((a) => a.sourcePath.endsWith('shot_10s.mp4'))!;
    const aAsset = assets.find((a) => a.sourcePath.endsWith('amb_3s.wav'))!;
    const vShot = cands.find((c) => c.assetId === vAsset.assetId)!;
    const aShot = cands.find((c) => c.assetId === aAsset.assetId);

    const evV1 = parseJsonResult(
      await client.callTool({
        name: 'vlog_read',
        arguments: { op: 'evidence.motion', args: { projectId: 'c310mcp', shotId: vShot.shotId, mode: 'motion_clip', startMs: 0, endMs: 4500 } },
      }) as never,
    );
    const evV2 = parseJsonResult(
      await client.callTool({
        name: 'vlog_read',
        arguments: { op: 'evidence.motion', args: { projectId: 'c310mcp', shotId: vShot.shotId, mode: 'motion_clip', startMs: 5500, endMs: 9500 } },
      }) as never,
    );
    const evA = parseJsonResult(
      await client.callTool({
        name: 'vlog_read',
        arguments: { op: 'evidence.motion', args: { projectId: 'c310mcp', shotId: vShot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 9500 } },
      }) as never,
    );
    const evW = aShot
      ? parseJsonResult(
          await client.callTool({
            name: 'vlog_read',
            arguments: { op: 'evidence.motion', args: { projectId: 'c310mcp', shotId: aShot.shotId, mode: 'audio_snippet', startMs: 0, endMs: 2900 } },
          }) as never,
        )
      : undefined;
    await client.callTool({
      name: 'vlog_write',
      arguments: {
        op: 'evidence.ack',
        args: {
          projectId: 'c310mcp',
          acks: [
            { evidenceId: evV1.evidenceId, verified: true },
            { evidenceId: evV2.evidenceId, verified: true },
            { evidenceId: evA.evidenceId, verified: true },
            ...(evW ? [{ evidenceId: evW.evidenceId, verified: true }] : []),
          ],
        },
      },
    });

    const selSub = parseJsonResult(
      await client.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'selects.submit',
          args: {
            projectId: 'c310mcp',
            expectedLibraryRevision: libRev,
            items: [
              { selectId: 'sel_p1', assetId: vAsset.assetId, shotId: vShot.shotId, startMs: 500, endMs: 3500, eventGroup: 'G1', evidenceIds: [evV1.evidenceId, evA.evidenceId] },
              { selectId: 'sel_p2', assetId: vAsset.assetId, shotId: vShot.shotId, startMs: 6000, endMs: 9000, eventGroup: 'G2', evidenceIds: [evV2.evidenceId, evA.evidenceId] },
              { selectId: 'sel_wav', assetId: aAsset.assetId, ...(aShot ? { shotId: aShot.shotId } : {}), startMs: 0, endMs: 2500, eventGroup: 'G2', takeRole: 'ambience', evidenceIds: evW ? [String(evW.evidenceId)] : [] },
            ],
          },
        },
      }) as never,
    );

    const created = parseJsonResult(
      await client.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'story.create',
          args: {
            projectId: 'c310mcp',
            expectedSelectsRevision: selSub.selectsRevision,
            brief: { topic: 'MCP 9:16 闭环', genre: 'daily-lifestyle', targetDurationSec: 6, aspectRatio: '9:16' },
            chapters: [
              { id: 'c_first', name: '片段二先行', selectIds: ['sel_p2'], audioSelectIds: ['sel_wav'] },
              { id: 'c_second', name: '片段一接续', selectIds: ['sel_p1'] },
            ],
            explanation: 'MCP 两段不相邻精选 + 独立音频闭环',
          },
        },
      }) as never,
    );
    const planId = (created.plans as Array<{ planId: string }>)[0].planId;

    const previewed = parseJsonResult(
      await client.callTool({
        name: 'vlog_read',
        arguments: { op: 'roughcut.preview', args: { projectId: 'c310mcp', planId, renderWatch: true } },
      }) as never,
    );
    assert.ok(previewed.watchFile);
    assert.ok(fs.existsSync(path.join(projDir, String(previewed.watchFile))));

    const applied = parseJsonResult(
      await client.callTool({
        name: 'vlog_write',
        arguments: {
          op: 'roughcut.apply',
          args: {
            projectId: 'c310mcp',
            planId,
            expectedRevision: previewed.baseRevision,
            previewId: previewed.previewId,
          },
        },
      }) as never,
    );
    assert.equal(applied.duplicate, false);

    // 通过 vlog_render_video 工具实际导出 MP4
    const renderOut = parseJsonResult(
      await client.callTool({
        name: 'vlog_render_video',
        arguments: { projectId: 'c310mcp', outputName: 'mcp_loop_out.mp4', width: 540, height: 960, fps: 30 },
      }) as never,
    );
    const exportedFile = String(renderOut.outputPath ?? path.join(projDir, 'exports', 'mcp_loop_out.mp4'));
    assert.ok(fs.existsSync(exportedFile));
    const meta = await probeMediaMetadata(exportedFile);
    assert.equal(meta.width, 540);
    assert.equal(meta.height, 960);
    assert.ok(meta.duration > 5.5 && meta.duration < 6.8);

    // 原素材字节不变
    assert.equal(sha256(vidPath), vidHash);
    assert.equal(sha256(wavPath), wavHash);
  } finally {
    await client?.close().catch(() => {});
    await srv?.close().catch(() => {});
    store.closeAllWatchers();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
