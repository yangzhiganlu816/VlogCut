import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

function getSafeRequire(): NodeRequire | null {
  if (typeof require === 'function') return require;
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url) {
    return createRequire(import.meta.url);
  }
  return null;
}

function findBundledBinary(fileName: string): string | null {
  const execDir = path.dirname(process.execPath);
  const candidates = [
    path.join(execDir, fileName),
    path.join(execDir, 'bin', fileName),
    path.resolve(execDir, '..', 'bin', fileName),
    process.env.VLOGCUT_ROOT ? path.join(path.resolve(process.env.VLOGCUT_ROOT), 'bin', fileName) : '',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

// 外部配置错误必须显式报告，不能悄悄改用另一个编码器。
function configuredBinary(kind: 'ffmpeg' | 'ffprobe'): string | undefined {
  const override = process.env[`VLOGCUT_${kind.toUpperCase()}_PATH`];
  const configPath = process.env.VLOGCUT_CONFIG_PATH ?? path.join(process.env.LOCALAPPDATA || os.homedir(), 'VlogCut', 'config.json');
  const settings = !override && fs.existsSync(configPath)
    ? JSON.parse(fs.readFileSync(configPath,'utf8').replace(/^\uFEFF/, '')) : {};
  let candidate = override || settings[`${kind}Path`];
  if (!candidate && kind === 'ffprobe') {
    const ff = process.env.VLOGCUT_FFMPEG_PATH || settings.ffmpegPath;
    if (ff) {
      const sibling = path.join(path.dirname(ff), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
      if (fs.existsSync(sibling)) candidate = sibling;
    }
  }
  if (!candidate) return;
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate) || !fs.statSync(candidate,{throwIfNoEntry:false})?.isFile())
    throw new Error(`无效的 ${kind} 可执行文件路径：${candidate}`);
  return candidate;
}

export function getFfmpegPath(): string {
  const override = configuredBinary('ffmpeg');
  if (override) return override;
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  const bundled = findBundledBinary(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (bundled) return bundled;
  try {
    const req = getSafeRequire();
    const mod = req ? (req('ffmpeg-static') as string | { default?: string }) : null;
    const bin = typeof mod === 'string' ? mod : mod?.default;
    if (bin && fs.existsSync(bin)) return bin;
  } catch {
    // ignore
  }
  return 'ffmpeg';
}

export function getFfprobePath(): string {
  const override = configuredBinary('ffprobe');
  if (override) return override;
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    return process.env.FFPROBE_PATH;
  }
  const bundled = findBundledBinary(process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  if (bundled) return bundled;
  try {
    const req = getSafeRequire();
    const mod = req ? (req('ffprobe-static') as { path?: string } | string) : null;
    const bin = typeof mod === 'string' ? mod : mod?.path;
    if (bin && fs.existsSync(bin)) return bin;
  } catch {
    // ignore
  }
  return 'ffprobe';
}

export interface ExecResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

interface ExecOptions {
  signal?: AbortSignal;
  cwd?: string;
  onStderrChunk?: (chunk: string) => void;
  consumeStdout?: (chunk: Buffer) => void;
}

export function execBinary(
  bin: string,
  args: string[],
  options: ExecOptions = {}
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, {
        cwd: options.cwd, signal:options.signal,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      // Some Windows sandbox/ACL environments deny libuv pipe creation (EPERM).
      // Fall back to temp files so FFmpeg/ffprobe invocations still work.
      if ((err as NodeJS.ErrnoException).code === 'EPERM') {
        runWithTempFiles(bin, args, options).then(resolve, reject);
        return;
      }
      reject(err);
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout?.on('data', (d: Buffer) => {
      if (options.consumeStdout) options.consumeStdout(d);
      else stdoutChunks.push(d);
    });
    child.stderr?.on('data', (d: Buffer) => {
      stderrChunks.push(d);
      if (options.onStderrChunk) {
        options.onStderrChunk(d.toString('utf8'));
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

async function runWithTempFiles(
  bin: string,
  args: string[],
  options: ExecOptions
): Promise<ExecResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlogcut-exec-'));
  const outPath = path.join(tmpDir, 'stdout.bin');
  const errPath = path.join(tmpDir, 'stderr.log');
  let outFd: number | null = null;
  let errFd: number | null = null;
  try {
    outFd = fs.openSync(outPath, 'w');
    errFd = fs.openSync(errPath, 'w');
    const code = await new Promise<number>((resolve, reject) => {
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(bin, args, {
          cwd: options.cwd, signal:options.signal,
          windowsHide: true,
          stdio: ['ignore', outFd!, errFd!],
        });
      } catch (err) {
        reject(err);
        return;
      }
      child.on('error', reject);
      child.on('close', (exitCode) => resolve(exitCode ?? -1));
    });
    if (options.consumeStdout) {
      for await (const bytes of fs.createReadStream(outPath)) options.consumeStdout(bytes as Buffer);
    }
    const stdout = options.consumeStdout ? Buffer.alloc(0) : fs.readFileSync(outPath);
    const stderr = fs.readFileSync(errPath, 'utf8');
    if (stderr && options.onStderrChunk) options.onStderrChunk(stderr);
    return { code, stdout, stderr };
  } finally {
    if (outFd !== null) {
      try {
        fs.closeSync(outFd);
      } catch {
        // ignore
      }
    }
    if (errFd !== null) {
      try {
        fs.closeSync(errFd);
      } catch {
        // ignore
      }
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup
    }
  }
}
