import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bin=path.join(root,'release','VlogCut-win32-x64');
if (!process.argv[2]) throw Error('请指定全新的输出目录');
const out=path.resolve(process.argv[2]);
assert.ok(!fs.existsSync(out)&&!out.startsWith(root+path.sep),'输出目录须在源码目录外且尚不存在');
fs.mkdirSync(path.join(out,'licenses'),{recursive:true});fs.mkdirSync(path.join(out,'projects'));
for(const f of ['VlogCut.exe','app','integrations','assets','licenses/npm-notices.txt', ...['node.exe','vlogcut-cli.exe','vlogcut-mcp.exe','vlogcut-cli.cjs','vlogcut-mcp.cjs'].map(x=>'bin/'+x)]){
 const src=path.join(bin,f);
 assert.ok(!fs.lstatSync(src).isSymbolicLink());
 fs.cpSync(src,path.join(out,f),{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()});
}
for(const f of ['LICENSE','THIRD_PARTY.md','WINDOWS.md'])fs.copyFileSync(path.join(root,f),path.join(out,f));
fs.writeFileSync(path.join(out,'使用说明.txt'),'\uFEFF'+fs.readFileSync(path.join(root,'WINDOWS.md'),'utf8'));
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
assert.equal(sha(process.execPath),sha(path.join(out,'bin/node.exe')));
const license=process.env.VLOGCUT_NODE_LICENSE;
if(license){fs.copyFileSync(license,path.join(out,'licenses/Node-LICENSE.txt'))}else{
 const resp=await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`);
 assert.ok(resp.ok);fs.writeFileSync(path.join(out,'licenses/Node-LICENSE.txt'),await resp.text());
}
assert.match(fs.readFileSync(path.join(out,'licenses/Node-LICENSE.txt'),'utf8'),/Node.js contributors/);
const nuget=JSON.parse(fs.readFileSync(path.join(root,'apps/desktop-win/obj/project.assets.json')));
const webview=Object.keys(nuget.libraries).find(k=>k.startsWith('Microsoft.Web.WebView2/'));
const deps=Object.values(nuget.project.frameworks)[0].downloadDependencies;
const names=[webview,...deps.filter(x=>/^Microsoft\.(NETCore|WindowsDesktop)\.App\.Runtime\./i.test(x.name)).map(x=>x.name+'/'+x.version.match(/[\d.]+/)[0])];
assert.equal(names.length,3);
for(const name of names){
 const dir=Object.keys(nuget.packageFolders).map(p=>path.join(p,name.toLowerCase())).find(p=>fs.existsSync(p));
 const files=fs.readdirSync(dir).filter(f=>/^(license|notice|third-party-notices)(\.txt)?$/i.test(f));
 assert.ok(files.length,name);for(const f of files)fs.copyFileSync(path.join(dir,f),path.join(out,'licenses',name.replace('/','-')+'-'+f));
}
const files=fs.readdirSync(out,{recursive:true}).filter(f=>fs.statSync(path.join(out,f)).isFile());
for(const f of files)assert.ok(!/ff(mpeg|probe)\.exe|\.(mp4|mov|wav|log|pdb|env)$|(^|[\\/])projects[\\/]/i.test(f),f);
fs.writeFileSync(out+'.sha256',files.sort().map(f=>sha(path.join(out,f))+'  '+f).join('\n')+'\n');console.log('portable:',files.length);
