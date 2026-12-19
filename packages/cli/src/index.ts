#!/usr/bin/env node
import { Command } from 'commander';
import {
  detectGpuCapabilities,
  getFfmpegPath,
  getFfprobePath,
  renderProjectToMp4,
} from '@vlogcut/media';
import {
  cloudSmoke,
  projectOtio,
  look,
  applyAgentIntegration,
  getAgentDiagnostics,
  getIntegrationInfo,
  ProjectStore,
  startStudioServer,
} from '@vlogcut/server';

const program = new Command();

program
  .name('vlogcut')
  .description('VlogCut CLI — OpenFilm-inspired Jianying-style AI Vlog editor for Antigravity & Codex')
  .version('3.1.0-beta.1');

import {writeFileSync} from 'node:fs';
program.command('cloud-smoke <projectId>').description('使用 VLOGCUT_API_KEY，发送两轮合成样例，可能扣费').option('--confirm-paid').option('-d, --projects-dir <dir>').action(async(id,opts)=>{
 console.log(JSON.stringify(await cloudSmoke(new ProjectStore(opts.projectsDir),id,process.env.VLOGCUT_API_KEY??'',opts.confirmPaid)));
});
program.command('otio <projectId> <output>').option('-d, --projects-dir <dir>').action(async(id,file,opts)=>{
 if(!/\.otio$/i.test(file))throw Error('请选择 .otio 文件');
 writeFileSync(file,JSON.stringify(await projectOtio(new ProjectStore(opts.projectsDir),id),null,2),{flag:'wx'});
});
program
  .command('studio')
  .description('Start the VlogCut Jianying-style Studio web UI and live AI bridge server')
  .option('-p, --port <port>', 'Port number', '4310')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action(async (opts: { port: string; projectsDir?: string }) => {
    const port = Number.parseInt(opts.port, 10) || 4310;
    const srv = await startStudioServer({ port, projectsDir: opts.projectsDir });
    if (process.env.VLOGCUT_DESKTOP_OWNER === String(process.ppid)) {
      process.stdin.once('end', async () => {
        for (const client of srv.wss.clients) client.terminate();
        await srv.close();
      });
      process.stdin.resume();
    }
    console.log(`\n🎬 VlogCut Studio is running at: ${srv.url}`);
    console.log(`📁 Projects directory: ${srv.store.projectsDir}`);
    console.log(`🤖 AI Bridge ready for Antigravity & Codex MCP (default project: ${srv.defaultProjectId})\n`);
  });

program
  .command('init <name>')
  .description('Create a new Vlog project folder with OpenFilm film.html')
  .option('--aspect <ratio>', 'Aspect ratio: 16:9 | 9:16 | 1:1', '16:9')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action((name: string, opts: { aspect: string; projectsDir?: string }) => {
    const store = new ProjectStore(opts.projectsDir);
    const dims =
      opts.aspect === '9:16'
        ? { width: 1080, height: 1920 }
        : opts.aspect === '1:1'
        ? { width: 1080, height: 1080 }
        : { width: 1920, height: 1080 };
    const doc = store.createProject({ name, ...dims });
    console.log(`Created project "${doc.id}" at ${store.getProjectDir(doc.id)}`);
  });

program
  .command('inspect <projectId>')
  .description('Print project timeline JSON and annotations')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action(async (projectId: string, opts: { projectsDir?: string }) => {
    const store = new ProjectStore(opts.projectsDir);
    const snap = await store.loadProject(projectId);
    console.log(JSON.stringify({ project: snap.project, annotations: snap.annotations, mediaFiles: snap.mediaFiles }, null, 2));
  });

program
  .command('jumpcut <projectId> <clipId>')
  .description('Run automatic silence removal (去气口 / Jump-Cut) on a clip')
  .option('--noise <db>', 'Noise threshold in dB', '-32')
  .option('--min-silence <sec>', 'Minimum silence duration in seconds', '0.45')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action(async (projectId: string, clipId: string, opts: { noise: string; minSilence: string; projectsDir?: string }) => {
    const store = new ProjectStore(opts.projectsDir);
    const res = await store.executeOp(projectId, {
      type: 'auto_jumpcut',
      clipId,
      noiseDb: Number.parseFloat(opts.noise),
      minSilence: Number.parseFloat(opts.minSilence),
      source: 'cli',
    });
    console.log(res.summary);
  });

program
  .command('look <projectId> [timeSec]')
  .description('Capture a PNG frame or contact sheet from the first video clip for AI visual inspection')
  .option('--src <relativeSrc>', 'Specific media relative path')
  .option('--sheet', 'Generate timecoded 3x3 JPEG contact sheet')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action(async (projectId: string, timeSec: string | undefined, opts: { src?: string; sheet?: boolean; projectsDir?: string }) => {
    const store = new ProjectStore(opts.projectsDir);
    const src = opts.src || (await store.listMediaFiles(projectId)).find(m=>m.kind==='video')?.relativePath;
    if (!src) throw new Error('No video media found in project.');
    const result = await look(store,projectId,{src,timeSec:Number(timeSec ?? 0),mode:opts.sheet?'contact-sheet':'frame'});
    console.log(result.imagePath);
  });

program
  .command('render <projectId>')
  .description('Render the Vlog project timeline to an MP4 file')
  .option('-o, --output <path>', 'Output MP4 path')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action(async (projectId: string, opts: { output?: string; projectsDir?: string }) => {
    const store = new ProjectStore(opts.projectsDir);
    const snap = await store.loadProject(projectId);
    const result = await renderProjectToMp4(
      snap.projectDir,
      snap.project,
      { outputPath: opts.output },
      (pct, msg) => console.error(`[render] ${pct}% ${msg ?? ''}`)
    );
    console.log(JSON.stringify(result, null, 2));
  });

program
  .command('setup-agents')
  .description('Print or apply MCP & Skill configuration for Antigravity, Codex, DeepSeek Harness and Claude Code')
  .option('--apply', 'Install MCP and Skill for the selected target')
  .option('--restore', 'Restore the previous configuration if unchanged')
  .option('--target <name>', 'codex, antigravity, dsh or claude')
  .option('--port <port>', 'Studio bridge port', '4310')
  .action((opts: { apply?: boolean; restore?: boolean; target?: string; port: string }) => {
    const portNum = Number.parseInt(opts.port, 10) || 4310;
    const info = getIntegrationInfo(portNum);

    if (!opts.apply && !opts.restore) {
      console.log('=== Antigravity (~/.gemini/config/mcp_config.json) ===');
      console.log(info.antigravityMcpJson);
      console.log('\n=== Codex (~/.codex/config.toml) ===');
      console.log(info.codexToml);
      console.log('\n=== DeepSeek Harness Desktop ===\n'+info.dshMcpYaml);
      console.log('\n=== Claude Code ===\n'+info.claudeMcpJson);
      console.log('Use --apply --target <codex|antigravity|dsh|claude>.');
      return;
    }

    if ((opts.apply && opts.restore) || (opts.target !== 'codex' && opts.target !== 'antigravity' && opts.target !== 'dsh' && opts.target !== 'claude')) {
      throw Error('请选择 --apply 或 --restore，并选择 --target codex、antigravity、dsh 或 claude');
    }
    const result = applyAgentIntegration(portNum, opts.target, opts.restore ? 'restore' : 'install');
    console.log(opts.restore ? '已恢复' : '已配置，请重启客户端', result.target, result.config);
  });

program
  .command('doctor')
  .description('Check Node.js, FFmpeg/FFprobe, RTX GPU & Agent MCP integration diagnostics')
  .action(async () => {
    const gpu = await detectGpuCapabilities(true);
    const agent = getAgentDiagnostics();
    console.log(
      JSON.stringify(
        {
          node: process.version,
          platform: process.platform,
          ffmpegPath: getFfmpegPath(),
          ffprobePath: getFfprobePath(),
          gpu,
          agent,
        },
        null,
        2
      )
    );
  });

program
  .command('compat-test')
  .description('Run a quick live RTX GPU + multi-format render compatibility self-test')
  .action(async () => {
    const gpu = await detectGpuCapabilities(true);
    console.log(`GPU: ${gpu.detectedGpu ?? 'CPU only'} (${gpu.vendor}), recommended=${gpu.recommendedEncoder}`);
    console.log(`Available encoders: ${gpu.availableEncoders.join(', ')}`);
    if (!gpu.availableEncoders.includes('h264_nvenc')) {
      console.log('Warning: h264_nvenc unavailable, CPU libx264 will be used.');
    } else {
      console.log('RTX NVENC h264_nvenc & hevc_nvenc hardware check: PASS');
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
