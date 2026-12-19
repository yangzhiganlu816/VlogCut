import { countTokens } from 'gpt-tokenizer';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerVlogcutTools } from '../packages/mcp/dist/tools.js';
import { StudioBridge } from '../packages/mcp/dist/bridge.js';
import { createEmptyProject, defaultClipForDoc } from '../packages/core/dist/index.js';
import { encodeCompactList } from '../packages/core/dist/token-optimizer/index.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-bench-ctx-'));
  try {
    const server = new McpServer({ name: 'bench', version: '3.0.0' });
    const client = new Client({ name: 'bench', version: '1' }, { capabilities: {} });
    const bridge = new StudioBridge({ projectsDir: tmp, actor: 'codex' });
    registerVlogcutTools(server, bridge);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);

    const tools = (await client.listTools()).tools;
    const schemaTokens = countTokens(JSON.stringify(tools));

    const d0 = await client.callTool({ name: 'vlog_discover_tools', arguments: {} });
    const d1 = await client.callTool({ name: 'vlog_discover_tools', arguments: { page: 1 } });
    const d2 = await client.callTool({ name: 'vlog_discover_tools', arguments: { page: 2 } });

    const disc0Tokens = countTokens(d0.content[0].text);
    const disc1Tokens = countTokens(d1.content[0].text);
    const disc2Tokens = countTokens(d2.content[0].text);

    // Compare 20-shot plan representation:
    // Group A (Raw FFmpeg / low-level add_clip ops) vs Group B (2.7 story.create) vs Group C (3.0 sequence+overrides shorthand)
    const rawOps = Array.from({ length: 20 }, (_, i) => ({
      op: 'add_clip',
      type: 'video',
      src: `assets/clip_${i}.mp4`,
      at: i * 2.5,
      inPoint: 1.0,
      outPoint: 3.5,
      speed: 1,
      volume: 1,
      transform: { left: 0, top: 0, width: 1920, height: 1080, rotate: 0, opacity: 1, borderRadius: 0, objectFit: 'contain' },
      filter: { presetId: 'natural_clean', brightness: 0, contrast: 1, saturation: 1, warmth: 0 },
    }));
    const v27Plan = {
      brief: { topic: '校园日常', targetDurationSec: 50 },
      chapters: Array.from({ length: 4 }, (_, c) => ({
        id: 'c' + c,
        name: '章节' + c,
        shotIds: Array.from({ length: 5 }, (_, j) => 's' + (c * 5 + j)),
      })),
      globalStyle: { lookPreset: 'natural_clean', motion: 'static' },
      shots: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['s' + i, { motion: 'static', transitionOut: 'cut' }])),
      explanation: '标准 2.7 计划',
    };
    const v30IntentPlan = {
      brief: { topic: '校园日常', targetDurationSec: 50 },
      chapters: [
        {
          id: 'c0',
          name: '校园',
          sequence: Array.from({ length: 20 }, (_, i) => 's' + i),
          intent: 'establish_place',
          rhythm: 'medium',
          preserve: ['natural-sound'],
          overrides: { s5: { intent: 'emotional_pause', duration: 4.0 } },
        },
      ],
      explanation: '3.0 意图简写',
    };

    // Partial re-edit comparison: full timeline JSON vs 3.0 timeline.range + edit.replace_range
    const doc = createEmptyProject('bench', '局部对比');
    const vTrack = doc.tracks.find((t) => t.kind === 'video');
    vTrack.clips = Array.from({ length: 60 }, (_, i) =>
      defaultClipForDoc(doc, { id: 'c' + i, type: 'video', src: 'assets/a.mp4', at: i * 2, duration: 2 }),
    );
    const fullTimelineTokens = countTokens(JSON.stringify(doc));
    const partialRangeTokens = countTokens(
      encodeCompactList('clips', vTrack.clips.slice(10, 14).map((c) => ({ id: c.id, at: c.at, dur: c.duration }))),
    );

    const report = {
      tokenizer: 'gpt-tokenizer (o200k_base)',
      defaultToolCount: tools.length,
      listToolsSchemaTokens: schemaTokens,
      discoveryTokens: { page0: disc0Tokens, page1: disc1Tokens, page2: disc2Tokens },
      planTokens20Shots: {
        groupA_rawOps: countTokens(JSON.stringify(rawOps)),
        groupB_v27Plan: countTokens(JSON.stringify(v27Plan)),
        groupC_v30Intent: countTokens(JSON.stringify(v30IntentPlan)),
      },
      partialEditContextTokens60Clips: {
        fullTimelineJson: fullTimelineTokens,
        v30RangeContext: partialRangeTokens,
      },
    };
    console.log(JSON.stringify(report, null, 2));
    await client.close();
    await server.close();
    bridge.localStore.closeAllWatchers();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
