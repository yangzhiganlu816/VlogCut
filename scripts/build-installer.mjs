import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const issPath = path.join(repoRoot, 'scripts', 'installer.iss');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = pkg.version;

function parseArgs(argv) {
  const args = { portableDir: null, outDir: path.join(repoRoot, 'release', 'installer') };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--portable-dir' && argv[i + 1]) {
      args.portableDir = path.resolve(argv[++i]);
    } else if (token === '--out-dir' && argv[i + 1]) {
      args.outDir = path.resolve(argv[++i]);
    } else if (token === '--help' || token === '-h') {
      console.log('Usage: node scripts/build-installer.mjs [--portable-dir <dir>] [--out-dir <dir>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${token}`);
    }
  }
  return args;
}

function findIscc() {
  const candidates = [];
  if (process.env.ISCC_EXE) candidates.push(process.env.ISCC_EXE);
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Inno Setup 6', 'ISCC.exe'));
  }
  candidates.push('C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe');
  candidates.push('C:\\Program Files\\Inno Setup 6\\ISCC.exe');

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  try {
    const found = execFileSync('where.exe', ['ISCC.exe'], { encoding: 'utf8', windowsHide: true })
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(Boolean);
    if (found && fs.existsSync(found)) return found;
  } catch {
    // ignore
  }
  throw new Error('未找到 Inno Setup 6 编译器 ISCC.exe。请安装 Inno Setup 6 或设置环境变量 ISCC_EXE。');
}

function validatePortableDir(dir) {
  assert.ok(fs.existsSync(dir) && fs.statSync(dir).isDirectory(), `便携目录不存在: ${dir}`);
  const required = [
    'VlogCut.exe',
    'bin/vlogcut-cli.exe',
    'bin/vlogcut-mcp.exe',
    'bin/node.exe',
    'app/index.html',
    'assets/skills-manifest.json',
    'licenses/Node-LICENSE.txt',
    'LICENSE',
    'THIRD_PARTY.md',
    'WINDOWS.md',
    '使用说明.txt',
  ];
  for (const rel of required) {
    const full = path.join(dir, rel);
    const st = fs.statSync(full, { throwIfNoEntry: false });
    assert.ok(st && st.isFile() && st.size > 0, `安装源缺少必需文件或为空: ${rel}`);
  }
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => {
    const st = fs.statSync(path.join(dir, f));
    return st.isFile();
  });
  for (const f of files) {
    assert.ok(
      !/ff(mpeg|probe)\.exe|\.(mp4|mov|wav|log|pdb|env)$|(^|[\\/])projects[\\/]/i.test(f),
      `公开安装源中检测到禁止文件: ${f}`
    );
  }
  console.log(`[installer] validated portable payload: ${files.length} files (FFmpeg-free)`);
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function main() {
  const { portableDir: inputPortableDir, outDir } = parseArgs(process.argv.slice(2));
  const iscc = findIscc();
  assert.ok(fs.existsSync(issPath), `找不到脚本: ${issPath}`);

  let portableDir = inputPortableDir;
  let tempRoot = null;
  try {
    if (!portableDir) {
      tempRoot = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'vlogcut-installer-src-'));
      portableDir = path.join(tempRoot, `VlogCut-${version}-Windows-x64`);
      console.log(`[installer] generating portable payload via scripts/portable.mjs -> ${portableDir}`);
      const res = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'portable.mjs'), portableDir], {
        cwd: repoRoot,
        stdio: 'inherit',
      });
      if (res.status !== 0) throw new Error(`scripts/portable.mjs failed (${res.status})`);
    }

    validatePortableDir(portableDir);
    fs.mkdirSync(outDir, { recursive: true });

    const baseName = `VlogCut-${version}-Windows-x64-Setup`;
    const exePath = path.join(outDir, `${baseName}.exe`);
    if (fs.existsSync(exePath)) fs.rmSync(exePath, { force: true });

    console.log(`[installer] compiling with ${iscc}`);
    const res = spawnSync(
      iscc,
      [
        `/DMyAppVersion=${version}`,
        `/DSourceDir=${portableDir}`,
        `/DOutputDir=${outDir}`,
        `/DOutputBaseFilename=${baseName}`,
        issPath,
      ],
      { cwd: path.dirname(issPath), stdio: 'inherit' }
    );
    if (res.status !== 0) {
      throw new Error(`ISCC.exe failed with exit code ${res.status}`);
    }

    assert.ok(fs.existsSync(exePath), `未生成安装程序: ${exePath}`);
    const sizeBytes = fs.statSync(exePath).size;
    const sha = sha256File(exePath);
    fs.writeFileSync(`${exePath}.sha256`, `${sha}  ${path.basename(exePath)}\n`, 'utf8');

    console.log(`[installer] OK: ${exePath}`);
    console.log(`[installer] Size: ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB (${sizeBytes} bytes)`);
    console.log(`[installer] SHA-256: ${sha}`);
  } finally {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
}

main();
