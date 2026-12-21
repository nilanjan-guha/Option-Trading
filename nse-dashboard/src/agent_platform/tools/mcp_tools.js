/**
 * In-Process MCP Client Bridge (agent_platform/tools/mcp_tools.js)
 *
 * Connects the local `option-trading-agent-mcp` server via `InMemoryTransport` so Agent A
 * and Agent B invoke repository, market-brain, sharded JSON, and documentation tools
 * through real Model Context Protocol calls with Zod validation.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTradingAgentMcpServer } from "../../mcp/trading_agent_mcp.js";

let _mcpPair = null;
let _connectingPromise = null;

async function ensureConnectedMcpClient() {
  if (_mcpPair?.client) return _mcpPair.client;
  if (_connectingPromise) return _connectingPromise;

  _connectingPromise = (async () => {
    const server = createTradingAgentMcpServer();
    const client = new Client({ name: "nse-agent-platform-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    _mcpPair = { server, client };
    return client;
  })();

  try {
    return await _connectingPromise;
  } finally {
    _connectingPromise = null;
  }
}

export async function listMcpTools() {
  const client = await ensureConnectedMcpClient();
  const res = await client.listTools();
  return (res?.tools || []).map((t) => ({ name: t.name, description: t.description }));
}

export async function callMcpTool(name, args = {}) {
  const client = await ensureConnectedMcpClient();
  const res = await client.callTool({ name, arguments: args });
  const text = res?.content?.find((c) => c.type === "text")?.text || "{}";
  try {
    return JSON.parse(text);
  } catch {
    return { ok: !res?.isError, raw: text };
  }
}
