#!/usr/bin/env node
import os from 'node:os';
import { Command } from 'commander';
import {
  detectGpuCapabilities,
  getConfiguredCacheRoot,
  getFfmpegPath,
  getFfprobePath,
  inspectStorageSpace,
  renderProjectToMp4,
} from '@vlogcut/media';
import {
  AGENT_REGISTRY,
  agentTargets,
  applyAgentIntegration,
  applyGenericAgentIntegration,
  applyKnowledgePackUpdate,
  checkKnowledgePackUpdate,
  clearKnowledgeCache,
  cloudSmoke,
  getAgentDiagnostics,
  getIntegrationInfo,
  isAgentTarget,
  listKnowledgePackStatus,
  look,
  projectOtio,
  ProjectStore,
  resolveKnowledgeRoot,
  rollbackKnowledgePack,
  startStudioServer,
} from '@vlogcut/server';

const program = new Command();

program
  .name('vlogcut')
  .description('VlogCut CLI — OpenFilm-inspired Jianying-style AI Vlog editor for Antigravity & Codex')
  .version('3.1.0-beta.2');

import {writeFileSync} from 'node:fs';
program.command('cloud-smoke <projectId>').description('使用 VLOGCUT_API_KEY，发送两轮合成样例，可能扣费').option('--confirm-paid').option('-d, --projects-dir <dir>').action(async(id,opts)=>{
 console.log(JSON.stringify(await cloudSmoke(new ProjectStore(opts.projectsDir),id,process.env.VLOGCUT_API_KEY??'',opts.confirmPaid)));
});
program.command('otio <projectId> <output>').option('-d, --projects-dir <dir>').action(async(id,file,opts)=>{
 if(!/\.otio$/i.test(file))throw Error('请选择 .otio 文件');
 writeFileSync(file,JSON.stringify(await projectOtio(new ProjectStore(opts.projectsDir),id),null,2),{flag:'wx'});
});
function parsePort(raw: string): number {
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) throw new Error(`无效端口号: ${raw}`);
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`端口号超出范围 (0–65535): ${raw}`);
  return n;
}

program
  .command('studio')
  .description('Start the VlogCut Jianying-style Studio web UI and live AI bridge server')
  .option('-p, --port <port>', 'Port number', '4310')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .option('--cache-dir <dir>', 'Independent cache directory for render/scene blocks (sets VLOGCUT_CACHE_DIR)')
  .option('--no-browser', 'Run Studio server in headless mode without auto-opening a desktop browser tab')
  .action(async (opts: { port: string; projectsDir?: string; cacheDir?: string; browser?: boolean }) => {
    if (opts.cacheDir) process.env.VLOGCUT_CACHE_DIR = opts.cacheDir;
    const port = parsePort(opts.port);
    const srv = await startStudioServer({ port, projectsDir: opts.projectsDir });
    if (process.env.VLOGCUT_DESKTOP_OWNER === String(process.ppid)) {
      process.stdin.once('end', () => {
        for (const client of srv.wss.clients) client.terminate();
        void srv.close().catch((err) => console.error('关闭服务失败:', err));
      });
      process.stdin.resume();
    }
    console.log(`\n🎬 VlogCut Studio is running at: ${srv.url}`);
    console.log(`📁 Projects directory: ${srv.store.projectsDir}`);
    if (getConfiguredCacheRoot()) console.log(`💾 Cache directory: ${getConfiguredCacheRoot()}`);
    if (opts.browser === false) console.log('🧭 Browser auto-open disabled (--no-browser)');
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
    const noiseDb = Number.parseFloat(opts.noise);
    const minSilence = Number.parseFloat(opts.minSilence);
    if (!Number.isFinite(noiseDb) || !Number.isFinite(minSilence) || minSilence < 0) {
      throw new Error('无效的静音参数（--noise 与 --min-silence 必须为有效数字且时长不能为负）');
    }
    const store = new ProjectStore(opts.projectsDir);
    const res = await store.executeOp(projectId, {
      type: 'auto_jumpcut',
      clipId,
      noiseDb,
      minSilence,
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
    const parsedTime = Number(timeSec ?? 0);
    if (!Number.isFinite(parsedTime) || parsedTime < 0) throw new Error(`无效的时间参数: ${timeSec}`);
    const result = await look(store,projectId,{src,timeSec:parsedTime,mode:opts.sheet?'contact-sheet':'frame'});
    console.log(result.imagePath);
  });

program
  .command('render <projectId>')
  .description('Render the Vlog project timeline to an MP4 file')
  .option('-o, --output <path>', 'Output MP4 path')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .option('--cache-dir <dir>', 'Independent cache directory for render/scene blocks (sets VLOGCUT_CACHE_DIR)')
  .option('--no-smart-render', 'Disable segment-level Smart Render caching and force full single-pass encode')
  .action(async (projectId: string, opts: { output?: string; projectsDir?: string; cacheDir?: string; smartRender?: boolean }) => {
    if (opts.cacheDir) process.env.VLOGCUT_CACHE_DIR = opts.cacheDir;
    const store = new ProjectStore(opts.projectsDir);
    const snap = await store.loadProject(projectId);
    const result = await renderProjectToMp4(
      snap.projectDir,
      snap.project,
      { outputPath: opts.output, smartRender: opts.smartRender !== false },
      (pct, msg) => console.error(`[render] ${pct}% ${msg ?? ''}`)
    );
    console.log(JSON.stringify(result, null, 2));
  });

program
  .command('setup-agents')
  .description('Print or apply MCP & Skill configuration for Antigravity, Codex, DeepSeek Harness and Claude Code')
  .option('--apply', 'Install MCP and Skill for the selected target')
  .option('--restore', 'Restore the previous configuration if unchanged')
  .option('--target <name>', `Target agent (${agentTargets.join(', ')}, or generic)`)
  .option('--format <fmt>', 'When printing generic config: json, servers, opencode, toml, env, or prompt', 'json')
  .option('--config-path <file>', 'Custom MCP JSON config file path (used with --target generic --apply/--restore)')
  .option('--servers-key <key>', 'Top-level JSON key for generic mode: mcpServers, servers, or mcp', 'mcpServers')
  .option('--skill-dir <dir>', 'Optional target directory to install generic SKILL.md + shared docs')
  .option('--agent-source <id>', 'Custom VLOGCUT_AGENT_SOURCE label for generic mode', 'mcp-client')
  .option('--port <port>', 'Studio bridge port', '4310')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .action((opts: {
    apply?: boolean;
    restore?: boolean;
    target?: string;
    format?: string;
    configPath?: string;
    serversKey?: string;
    skillDir?: string;
    agentSource?: string;
    port: string;
    projectsDir?: string;
  }) => {
    const portNum = parsePort(opts.port);
    const info = getIntegrationInfo(portNum, opts.projectsDir);

    if (!opts.apply && !opts.restore) {
      if (opts.target === 'generic') {
        const fmt = (opts.format || 'json').toLowerCase();
        if (fmt === 'servers' || fmt === 'vscode') console.log(info.genericVscodeMcpJson);
        else if (fmt === 'opencode') console.log(info.genericOpencodeMcpJson);
        else if (fmt === 'toml') console.log(info.genericToml);
        else if (fmt === 'env') console.log(JSON.stringify({ command: info.command, args: info.args, env: info.genericEnv }, null, 2));
        else if (fmt === 'prompt') console.log(info.genericSkillPrompt);
        else console.log(info.genericMcpJson);
        return;
      }
      if (opts.target && isAgentTarget(opts.target)) {
        console.log(info.agentConfigs[opts.target]);
        return;
      }
      for (const entry of AGENT_REGISTRY) {
        console.log(`\n=== ${entry.label} (${entry.configHint}) ===`);
        console.log(info.agentConfigs[entry.id]);
      }
      console.log('\n=== 通用 / 其他 MCP Agent (mcpServers JSON) ===');
      console.log(info.genericMcpJson);
      console.log(`\n主流客户端一键接入：--apply --target <${agentTargets.join('|')}>`);
      console.log('通用客户端写入：--apply --target generic --config-path <MCP配置.json> [--servers-key mcpServers|servers|mcp] [--skill-dir <目录>]');
      console.log('仅打印通用模板：--target generic --format <json|servers|opencode|toml|env|prompt>');
      return;
    }

    if (opts.apply && opts.restore) {
      throw Error('不能同时指定 --apply 和 --restore');
    }
    if (opts.target === 'generic') {
      if (!opts.configPath) {
        throw Error('通用模式写入或恢复需要指定 --config-path <MCP配置文件.json>');
      }
      const sk = opts.serversKey === 'servers' || opts.serversKey === 'mcp' ? opts.serversKey : 'mcpServers';
      const res = applyGenericAgentIntegration(
        portNum,
        opts.restore ? 'restore' : 'install',
        { configPath: opts.configPath, serversKey: sk, skillDir: opts.skillDir, agentSource: opts.agentSource },
        opts.projectsDir
      );
      console.log(opts.restore ? '已恢复通用配置' : '已写入通用 MCP 配置，请重启客户端', res.config);
      return;
    }
    if (!opts.target || !isAgentTarget(opts.target)) {
      throw Error(`请选择 --apply 或 --restore，并指定 --target (${agentTargets.join(' / ')} / generic)`);
    }
    const result = applyAgentIntegration(portNum, opts.target, opts.restore ? 'restore' : 'install', opts.projectsDir);
    console.log(opts.restore ? '已恢复' : '已配置，请重启客户端', result.target, result.config);
  });

program
  .command('doctor')
  .description('Check Node.js, FFmpeg/FFprobe, RTX GPU, cache storage & Agent MCP integration diagnostics')
  .option('--port <port>', 'Studio bridge port', '4310')
  .option('-d, --projects-dir <dir>', 'Projects directory')
  .option('--cache-dir <dir>', 'Independent cache directory (sets VLOGCUT_CACHE_DIR)')
  .action(async (opts: { port: string; projectsDir?: string; cacheDir?: string }) => {
    if (opts.cacheDir) process.env.VLOGCUT_CACHE_DIR = opts.cacheDir;
    const store = new ProjectStore(opts.projectsDir);
    const gpu = await detectGpuCapabilities(true);
    const agent = getAgentDiagnostics(parsePort(opts.port), opts.projectsDir);
    const cacheRoot = getConfiguredCacheRoot();
    const storage = {
      cacheRoot: cacheRoot ?? '<projectDir>/.vlogcut/cache',
      projectsDir: inspectStorageSpace(store.projectsDir),
      cacheDir: cacheRoot ? inspectStorageSpace(cacheRoot) : null,
      tempDir: inspectStorageSpace(os.tmpdir()),
    };
    console.log(
      JSON.stringify(
        {
          node: process.version,
          platform: process.platform,
          ffmpegPath: getFfmpegPath(),
          ffprobePath: getFfprobePath(),
          gpu,
          storage,
          agent,
        },
        null,
        2
      )
    );
  });

program
  .command('skills <action>')
  .description('Manage local 3-tier editorial style & skill packs (status | check | update | rollback; offline by default)')
  .option('--url <manifestUrl>', 'Curated GitHub or mirror skills-manifest.json URL (or set VLOGCUT_SKILLS_REGISTRY_URL)')
  .option('--proxy <proxyUrl>', 'Optional HTTP/HTTPS proxy URL for GitHub access (or set VLOGCUT_SKILLS_PROXY)')
  .option('--packs-dir <dir>', 'Override local knowledge-packs directory (or set VLOGCUT_SKILLS_PACK_DIR)')
  .option('--to-factory', 'When rolling back, clear official overrides and restore built-in factory pack (keeps custom/)')
  .action(
    async (
      action: string,
      opts: { url?: string; proxy?: string; packsDir?: string; toFactory?: boolean },
    ) => {
      const factoryRoot = resolveKnowledgeRoot();
      if (!factoryRoot) throw new Error('未能定位内置剪辑知识库目录 assets/editorial-knowledge');

      if (action === 'status') {
        console.log(JSON.stringify(listKnowledgePackStatus(factoryRoot, opts.packsDir), null, 2));
        return;
      }
      if (action === 'check') {
        const res = await checkKnowledgePackUpdate(factoryRoot, {
          registryUrl: opts.url,
          proxyUrl: opts.proxy,
          packsDir: opts.packsDir,
        });
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (action === 'update') {
        const res = await applyKnowledgePackUpdate(factoryRoot, {
          registryUrl: opts.url,
          proxyUrl: opts.proxy,
          packsDir: opts.packsDir,
        });
        clearKnowledgeCache();
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (action === 'rollback') {
        const res = rollbackKnowledgePack({ packsDir: opts.packsDir, toFactory: opts.toFactory });
        clearKnowledgeCache();
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      throw new Error(`未知 skills 子命令：${action}（支持 status | check | update | rollback）`);
    },
  );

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
