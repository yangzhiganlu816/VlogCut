import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
if (!process.argv[2]) throw Error('指定新的源码快照输出路径');
const dest=path.resolve(process.argv[2]);
if(fs.existsSync(dest)||dest.startsWith(root+path.sep)) throw Error('输出必须是工作区外的新目录');
const allow=[/^docs\/images\/(studio|connect|roughcut)\.png$/,/^(WINDOWS.md|README.md|SECURITY.md|CONTRIBUTING.md|THIRD_PARTY.md|CHANGELOG.md|LICENSE|\.gitignore|package(-lock)?\.json|tsconfig\.base\.json)$/, /^\.github\/workflows\/windows\.yml$/,
 /^(apps\/studio|packages\/(cli|media|core|server|mcp))\/(package\.json|tsconfig\.json|src\/.+\.(ts|tsx|css))$/,
 /^apps\/studio\/(vite\.config\.ts|index\.html|public\/logo\.svg)$/, /^apps\/desktop-win\/(VlogCut\.csproj|MediaSetup\.cs|MainForm\.cs|Program\.cs|ServerJob\.cs|vlogcut\.ico)$/,
 /^scripts\/(portable|benchmark-agent|benchmark-context|benchmark-render|build-exe|build-installer|build-skills-manifest|check-release|check-skills-coherence|export-gaps\.test|source-snapshot|sync-schemas|sync-upstream-skills)\.mjs$/, /^scripts\/(Launcher\.cs|installer\.iss)$/, /^scripts\/windows-ci\.yml\.example$/,
 /^(assets\/(editorial-knowledge|master-presets)|integrations\/(shared|antigravity|codex|generic)|benchmarks\/(scenarios|rubric))\/.+\.(md|toml|json|cube)$/, /^assets\/(skills-manifest|upstream-watch)\.json$/];
const manifest=[];
function walk(rel=''){
 for(const e of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){
  const p=rel?rel+'/'+e.name:e.name;
  if(e.isSymbolicLink())continue;
  if(e.isDirectory()){
   if(!rel&&!['apps','packages','scripts','integrations','assets','benchmarks','.github','docs'].includes(e.name))continue;
   if(!['node_modules','bin','obj','dist','release','projects','reports','.git','.vlogcut'].includes(e.name))walk(p);
  }else if(e.isFile()&&allow.some(r=>r.test(p))){
   const bytes=fs.readFileSync(path.join(root,p));
   if(!p.endsWith('.ico')&&!p.endsWith('.png')&&(bytes.includes(0)||/\b[A-Z]:[\\/]+Users[\\/]+[^\s]+|BEGIN (?:RSA |EC )?PRIVATE KEY|\bsk-[\w-]{30,}/i.test(bytes.toString())))throw Error('请检查文件内容：'+p);
   const to=path.join(dest,p);fs.mkdirSync(path.dirname(to),{recursive:true});fs.writeFileSync(to,bytes,{flag:'wx'});
   manifest.push(createHash('sha256').update(bytes).digest('hex')+'  '+p);
  }
 }
}
walk();fs.writeFileSync(dest+'.sha256',manifest.sort().join('\n')+'\n',{flag:'wx'});console.log('snapshot files',manifest.length);
