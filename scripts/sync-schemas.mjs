import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerVlogcutTools } from '../packages/mcp/dist/tools.js';
import fs from 'node:fs';
const s = new McpServer({ name: 'local', version: '1' }),
  c = new Client({ name: 'test', version: '1' }),
  [a, b] = InMemoryTransport.createLinkedPair();
registerVlogcutTools(s, {});
await s.connect(a);
await c.connect(b);
const tools = (await c.listTools()).tools
  .map(({ name, inputSchema }) => ({ name, inputSchema }))
  .sort((a, b) => (a.name < b.name ? -1 : 1));
if (tools.length !== 12) throw Error('核心入口数量异常');
fs.writeFileSync(
  'packages/server/src/intelligence/core-schemas.ts',
  '// 由 scripts/sync-schemas.mjs 从 MCP 注册表生成。\nexport const schemas=' + JSON.stringify(tools) + ';\n',
);
await c.close();
await s.close();
