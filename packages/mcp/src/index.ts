#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StudioBridge } from './bridge.js';
import { VLOGCUT_MCP_INSTRUCTIONS } from './instructions.js';
import { registerVlogcutTools } from './tools.js';

export { VLOGCUT_MCP_INSTRUCTIONS };

export async function startMcpServer() {
  const server = new McpServer(
    {
      name: 'vlogcut',
      version: '3.1.0-beta.2',
    },
    {
      instructions: VLOGCUT_MCP_INSTRUCTIONS,
    },
  );

  const bridge = new StudioBridge();
  registerVlogcutTools(server, bridge);

  const transport = new StdioServerTransport();
  process.stdin.once('end', () => bridge.localStore.closeAllWatchers());
  await server.connect(transport);
  console.error('[vlogcut-mcp] MCP server ready over stdio');
}

startMcpServer().catch((err) => {
  console.error('[vlogcut-mcp] fatal error:', err);
  process.exit(1);
});
