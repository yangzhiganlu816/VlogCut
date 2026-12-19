import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const json = f => JSON.parse(read(f));
const pkg = json('package.json'), lock = json('package-lock.json');
assert.equal(lock.version,pkg.version);
for (const k of ['', 'apps/studio', ...['core','cli','media','server','mcp'].map(n=>'packages/'+n)]) {
  const p=json(path.join(k,'package.json'));
  assert.equal(p.license,'MIT',k);
  assert.equal(lock.packages[k].license,p.license,k);
  assert.equal(p.version,pkg.version,k);
  assert.equal(lock.packages[k].version,pkg.version,k);
  for (const field of ['dependencies','devDependencies']) {
    assert.deepEqual(lock.packages[k][field]??{},p[field]??{},k+' '+field);
    for (const [name,v] of Object.entries(p[field]??{})) if(name.startsWith('@vlogcut/')) assert.equal(v,pkg.version);
  }
}
for (const f of ['packages/cli/src/index.ts','packages/mcp/src/index.ts','packages/server/src/server.ts','apps/studio/src/components/TopBar.tsx','apps/studio/index.html','apps/desktop-win/VlogCut.csproj','scripts/build-exe.mjs']) assert.ok(read(f).includes(pkg.version),f);
const required=['README.md','SECURITY.md','CONTRIBUTING.md','THIRD_PARTY.md','CHANGELOG.md','integrations/shared/director-protocol.md'];
for(const f of required)assert.ok(read(f).trim(),f);
if(process.argv.includes('--public')) {
  assert.ok(fs.existsSync(path.join(root,'LICENSE')) && read('LICENSE').trim().length>200,'缺少权利人确认的项目 LICENSE，不得公开发布');
  for (const text of ['MIT License','Copyright (c)','Permission is hereby granted','THE SOFTWARE IS PROVIDED']) assert.ok(read('LICENSE').includes(text),text);
  assert.ok(read('README.md').includes('(LICENSE)'));
  assert.ok(!read('README.md').includes('待确认许可'),'请先复核许可说明');
}
console.log('Workspace and version checks passed:',pkg.version,process.argv.includes('--public')?'public preflight':'local RC only');
