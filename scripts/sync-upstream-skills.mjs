import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 仅限维护者只读检查上游开源 Skill 仓库的最新版本与提交，绝不自动覆盖本地运行态知识库。
 * 用法：node scripts/sync-upstream-skills.mjs [--proxy http://127.0.0.1:7890]
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const watchPath = path.join(repoRoot, 'assets', 'upstream-watch.json');

const proxyIdx = process.argv.indexOf('--proxy');
const proxyUrl =
  (proxyIdx >= 0 ? process.argv[proxyIdx + 1] : '') ||
  process.env.VLOGCUT_SKILLS_PROXY ||
  process.env.HTTPS_PROXY ||
  '';

const githubToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

async function fetchJson(url) {
  if (proxyUrl) {
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = ['-fsSL', '--max-time', '12', '-H', 'User-Agent: VlogCut-Upstream-Watch/3.1'];
    if (githubToken) args.push('-H', `Authorization: Bearer ${githubToken}`);
    args.push('-x', proxyUrl, url);
    const text = execFileSync(curlBin, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    return JSON.parse(text);
  }
  const headers = { 'User-Agent': 'VlogCut-Upstream-Watch/3.1' };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.json();
}

const config = JSON.parse(fs.readFileSync(watchPath, 'utf8'));
const report = [];

for (const item of config.upstreams) {
  try {
    const meta = await fetchJson(`https://api.github.com/repos/${item.repo}`);
    const branch = meta.default_branch || 'main';
    const commit = await fetchJson(`https://api.github.com/repos/${item.repo}/commits/${branch}`);
    let latestRelease = null;
    try {
      const rels = await fetchJson(`https://api.github.com/repos/${item.repo}/releases?per_page=1`);
      if (Array.isArray(rels) && rels[0]) {
        latestRelease = { tag: rels[0].tag_name, publishedAt: rels[0].published_at };
      }
    } catch {
      // repo may not publish releases
    }
    report.push({
      id: item.id,
      repo: item.repo,
      expectedLicense: item.license,
      actualLicense: meta.license?.spdx_id ?? 'NONE',
      stars: meta.stargazers_count,
      defaultBranch: branch,
      headSha: commit.sha?.slice(0, 12),
      headDate: commit.commit?.committer?.date ?? null,
      headMessage: (commit.commit?.message ?? '').split(/\r?\n/)[0].slice(0, 120),
      latestRelease,
      vlogcutTarget: item.vlogcutTarget,
    });
  } catch (err) {
    report.push({
      id: item.id,
      repo: item.repo,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

console.log(
  JSON.stringify(
    {
      mode: 'read-only-upstream-watch',
      checkedAt: new Date().toISOString(),
      note: '仅输出上游版本动态报告，严禁绕过人工提纯与 check:skills 防冲突闸门直接写入本地运行态知识库。',
      report,
    },
    null,
    2,
  ),
);
