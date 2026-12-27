import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const releaseDir = path.join(repoRoot, 'release', 'VlogCut-win32-x64');
const binDir = path.join(releaseDir, 'bin');
const appDir = path.join(releaseDir, 'app');
const integrationsOutDir = path.join(releaseDir, 'integrations');
const projectsOutDir = path.join(releaseDir, 'projects');
const tmpDir = path.join(repoRoot, '.tmp-exe-build');

function run(cmd, args, opts = {}) {
  const isBatch = cmd.endsWith('.cmd') || cmd.endsWith('.bat');
  const execCmd = isBatch ? (process.env.ComSpec || 'cmd.exe') : cmd;
  const execArgs = isBatch ? ['/d', '/s', '/c', cmd, ...args] : args;
  const res = spawnSync(execCmd, execArgs, {
    cwd: repoRoot,
    stdio: 'inherit',
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function copyDirFresh(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function findEsbuildBin() {
  const winBin = path.join(repoRoot, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe');
  if (fs.existsSync(winBin)) return winBin;
  const cmdBin = path.join(repoRoot, 'node_modules', '.bin', 'esbuild.cmd');
  if (fs.existsSync(cmdBin)) return cmdBin;
  throw new Error('Could not locate esbuild binary in node_modules');
}

function buildNodeEntry(esbuildBin, name) {
  const entryJs = path.join(repoRoot, 'packages', name, 'dist', 'index.js');
  const cjsOut = path.join(binDir, 'vlogcut-' + name + '.cjs');
  run(esbuildBin, [
    entryJs,
    '--bundle',
    '--platform=node',
    '--target=node22',
    '--format=cjs',
    // 打包版使用 CommonJS 的 __dirname 和 require，ESM 回退分支不参与打包。
    '--define:import.meta=undefined',
    '--external:bufferutil',
    '--external:utf-8-validate',
    '--external:ffmpeg-static',
    '--external:ffprobe-static',
    `--outfile=${cjsOut}`,
  ]);

  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  run(compiler, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', '/define:' + name.toUpperCase(),
    '/out:' + path.join(binDir,'vlogcut-' + name + '.exe'),path.join(repoRoot,'scripts','Launcher.cs')]);
}

function verifyExecutables() {
  for (const name of ['VlogCut.exe','bin/vlogcut-cli.exe','bin/vlogcut-mcp.exe','bin/ffmpeg.exe','bin/ffprobe.exe','bin/node.exe','bin/vlogcut-cli.cjs','bin/vlogcut-mcp.cjs','app/index.html','assets/editorial-knowledge/storytelling/establishing-shot.md','assets/skills-manifest.json']) {
    const file = path.join(releaseDir,name);
    if (!fs.statSync(file,{throwIfNoEntry:false})?.size) throw new Error('发布文件缺失或为空: '+file);
  }
  const version = JSON.parse(fs.readFileSync(path.join(repoRoot,'package.json'),'utf8')).version;
  // Copy portable bundle to an isolated normal-integrity temp directory outside .gemini ACL restrictions
  const normalTempBase = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : os.tmpdir();
  fs.mkdirSync(normalTempBase, { recursive: true });
  const verifyDir = fs.mkdtempSync(path.join(normalTempBase, 'vlogcut-pkg-verify-'));
  try {
    for (const entry of ['VlogCut.exe','使用说明.txt','app','assets','bin','integrations','licenses']) {
      const src = path.join(releaseDir, entry);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(verifyDir, entry), { recursive: true });
    }
    const verifyProjects = path.join(verifyDir, 'verify-projects');
    fs.mkdirSync(verifyProjects, { recursive: true });
    const vBin = path.join(verifyDir, 'bin');

    const cli = execFileSync(path.join(vBin,'vlogcut-cli.exe'), ['--version'], {encoding:'utf8',windowsHide:true,timeout:15000});
    if (cli.trim() !== version) throw new Error('CLI 版本检查失败: '+cli);

    execFileSync(path.join(vBin,'ffmpeg.exe'), ['-version'], {encoding:'utf8',windowsHide:true,timeout:15000});
    execFileSync(path.join(vBin,'ffprobe.exe'), ['-version'], {encoding:'utf8',windowsHide:true,timeout:15000});

    const mcpLines = [
      JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'verify',version}}}),
      JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),
      JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list',params:{}}),
    ].join('\n') + '\n';
    const reply = execFileSync(path.join(vBin,'vlogcut-mcp.exe'), [], {
      env:{
        ...process.env,
        VLOGCUT_PROJECTS_DIR: verifyProjects,
        VLOGCUT_HEADLESS: '1',
        VLOGCUT_FFMPEG_PATH: path.join(vBin,'ffmpeg.exe'),
        VLOGCUT_FFPROBE_PATH: path.join(vBin,'ffprobe.exe'),
      },
      input: mcpLines,
      encoding:'utf8', windowsHide:true, timeout:20000, stdio:['pipe','pipe','pipe'],
    });
    const parsed = reply.trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
    const initMsg = parsed.find(m => m.id === 1);
    const listMsg = parsed.find(m => m.id === 2);
    if (initMsg?.result?.serverInfo?.version !== version) {
      throw new Error('MCP 版本检查失败: ' + JSON.stringify(initMsg?.result?.serverInfo));
    }
    const tools = listMsg?.result?.tools ?? [];
    if (tools.length > 12 || !tools.some(t=>t.name==='vlog_discover_tools')) throw new Error('MCP 核心工具检查失败');
    console.log('独立权限目录自检通过: CLI '+version+' / MCP '+tools.length+' tools / FFmpeg+ffprobe OK');
  } finally {
    fs.rmSync(verifyDir, { recursive: true, force: true });
  }
}

function main() {
  if (fs.existsSync(releaseDir) && fs.readdirSync(releaseDir).length) {
    throw Error('输出目录非空，拒绝覆盖或混入旧工程。请在全新隔离目录打包。');
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const localBuildTemp = path.join(tmpDir, 'vite-temp');
  fs.mkdirSync(localBuildTemp, { recursive: true });

  try {
    console.log('=== [1/5] Building all 6 VlogCut workspaces ===');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    run(npmCmd, ['run', 'build'], {
      env: {
        ...process.env,
        TEMP: localBuildTemp,
        TMP: localBuildTemp,
      },
    });

    console.log('\n=== [2/5] Bundling CLI & MCP with a shared Node.js runtime ===');
    const esbuildBin = findEsbuildBin();
    fs.copyFileSync(process.execPath,path.join(binDir,'node.exe'));
    buildNodeEntry(esbuildBin,'cli');
    buildNodeEntry(esbuildBin,'mcp');

    console.log('\n=== [3/5] Copying Studio UI, FFmpeg/FFprobe & AI Integrations ===');
    copyDirFresh(path.join(repoRoot, 'apps', 'studio', 'dist'), appDir);
    copyDirFresh(path.join(repoRoot, 'integrations'), integrationsOutDir);
    copyDirFresh(path.join(repoRoot,'assets','master-presets'),path.join(releaseDir,'assets','master-presets'));
    copyDirFresh(path.join(repoRoot,'assets','editorial-knowledge'),path.join(releaseDir,'assets','editorial-knowledge'));
    for (const assetJson of ['skills-manifest.json', 'upstream-watch.json']) {
      const srcJson = path.join(repoRoot, 'assets', assetJson);
      if (fs.existsSync(srcJson)) fs.copyFileSync(srcJson, path.join(releaseDir, 'assets', assetJson));
    }

    const ffmpegSrc = path.join(repoRoot, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe');
    const ffprobeSrc = path.join(repoRoot, 'node_modules', 'ffprobe-static', 'bin', 'win32', 'x64', 'ffprobe.exe');
    if (!fs.existsSync(ffmpegSrc)) throw new Error(`Missing ffmpeg binary at ${ffmpegSrc}`);
    if (!fs.existsSync(ffprobeSrc)) throw new Error(`Missing ffprobe binary at ${ffprobeSrc}`);
    fs.copyFileSync(ffmpegSrc, path.join(binDir, 'ffmpeg.exe'));
    fs.copyFileSync(ffprobeSrc, path.join(binDir, 'ffprobe.exe'));

    const notices = path.join(releaseDir, 'licenses');
    fs.mkdirSync(notices, {recursive:true});
    for (const file of ['LICENSE','THIRD_PARTY.md']) fs.copyFileSync(path.join(repoRoot,file),path.join(releaseDir,file));
    for (const name of ['ffmpeg.exe.LICENSE','ffmpeg.exe.README']) {
      fs.copyFileSync(path.join(path.dirname(ffmpegSrc), name), path.join(notices,name));
    }
    const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8'));
    const dependencies = [];
    for (const [rel, pkg] of Object.entries(lock.packages)) {
      if (!rel.includes('node_modules/') || pkg.dev || pkg.link) continue;
      const folder = path.join(repoRoot,rel);
      if (!fs.existsSync(folder)) continue;
      const name = rel.split('node_modules/').at(-1);
      const files = fs.readdirSync(folder);
      const file = files.find(n => /^licen[sc]e(\.(md|txt))?$/i.test(n)) ?? files.find(n=>/^readme\.md$/i.test(n));
      dependencies.push([name, pkg.version, pkg.license ?? '请核实', file && fs.statSync(path.join(folder,file)).isFile()
        ? fs.readFileSync(path.join(folder,file),'utf8') : ''].join('\n'));
    }
    fs.writeFileSync(path.join(notices,'npm-notices.txt'),dependencies.join('\n\n---\n\n'));
    fs.mkdirSync(projectsOutDir, { recursive: true });
    // 不随程序发布本机工程。

    console.log('\n=== [4/5] Publishing native Windows desktop shell (VlogCut.exe) ===');
    run('dotnet', [
      'publish',
      path.join(repoRoot, 'apps', 'desktop-win', 'VlogCut.csproj'),
      '-c',
      'Release',
      '-r',
      'win-x64',
      '--self-contained',
      'true',
      '-p:PublishSingleFile=true',
      '-p:IncludeNativeLibrariesForSelfExtract=true',
      '-p:DebugType=None',
      '-p:DebugSymbols=false',
      '-p:AllowedReferenceRelatedFileExtensions=none',
      '-o',
      releaseDir,
    ]);

    console.log('\n=== [5/5] Writing quickstart guide ===');
    fs.writeFileSync(
      path.join(releaseDir, '使用说明.txt'),
      [
        'VlogCut Studio 3.1.0-beta.2 (Windows 桌面便携版)',
        '====================================',
        '',
        '1. 双击根目录 VlogCut.exe 即可直接启动（内置 WebView2 桌面端 + 本地 4310 服务 + 自动硬件编码 / CPU 回退）。',
        '2. bin\\vlogcut-cli.exe：命令行与服务入口（studio / render / jumpcut / doctor / setup-agents / skills）。',
        '3. bin\\vlogcut-mcp.exe：独立 MCP 协议端（可在 Studio 右上角点击 AI 接入 ->「选择客户端并确认」，支持 16 款国内外主流客户端及通用 MCP 接入）。',
        '4. 本地风格知识库：内置 12 套风格提示词卡与 4 个按需模块；默认纯离线，可在 AI 接入面板或运行 `bin\\vlogcut-cli.exe skills check|update|rollback` 按需校验更新。',
        '5. projects\\：默认 Vlog 工程与导出成片存放目录；支持整体打包移动该文件夹。',
      ].join('\r\n') + '\r\n',
      'utf8'
    );

    verifyExecutables();
    console.log(`\n✅ Packaged Windows desktop EXE successfully:\n   ${path.join(releaseDir, 'VlogCut.exe')}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
