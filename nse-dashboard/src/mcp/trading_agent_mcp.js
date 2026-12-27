/**
 * Unified Option-Trading MCP Server (src/mcp/trading_agent_mcp.js)
 *
 * Exposes Repository, Sibling Submodule, Sharded Market Data, Strategy Learning,
 * Order-Flow, Docs Research, and Engineering Task tools over Model Context Protocol
 * with Zod input validation. Supports In-Memory linked client AND standalone Stdio transport.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "url";
import { z } from "zod";
import { searchWholeRepository } from "../agent_platform/repository/code_search.js";
import { getFileDependencies } from "../agent_platform/repository/dependency_mapper.js";
import { readRepoFile } from "../agent_platform/repository/file_reader.js";
import { getGitContext } from "../agent_platform/repository/git_manager.js";
import { queryJsonShard, queryLargeMarketArtifact } from "../agent_platform/data_store/json_shard_store.js";
import { getEngineeringTask, listEngineeringTasks } from "../agent_platform/runtime/task_manager.js";
import {
  getBacktestEvidence,
  getDataSourceHealth,
  getLearningState,
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
  getStrategyLeaderboard,
  getTradeOutcomeMemory,
  getVaultCoverage,
} from "../agent_platform/tools/market_context_tools.js";
import { getLatestMlReport, getMlServiceHealth } from "../agent_platform/tools/ml_bridge.js";
import { searchExternalDocumentation } from "../agent_platform/tools/research_tools.js";
import { fetchPageWithObscura, getObscuraStatus, scrapePagesWithObscura } from "../agent_platform/tools/obscura_browser.js";

function asJsonText(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function createTradingAgentMcpServer() {
  const server = new McpServer({
    name: "option-trading-agent-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "repo_search",
    {
      description: "Search whole repository & sibling modules (nse-dashboard, freellmapi, Moneycontrol_api, fii-dii-activity-api, nse-mcp).",
      inputSchema: {
        query: z.string().min(1),
        topK: z.number().int().min(1).max(15).optional(),
        kinds: z.array(z.string()).optional(),
      },
    },
    async ({ query, topK = 6, kinds }) => asJsonText(searchWholeRepository(query, { topK, kinds }))
  );

  server.registerTool(
    "repo_read",
    {
      description: "Safely read bounded lines from a file inside the repository.",
      inputSchema: {
        relPath: z.string().min(1),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional(),
      },
    },
    async ({ relPath, startLine = 1, endLine = 140 }) => asJsonText(readRepoFile(relPath, { startLine, endLine }))
  );

  server.registerTool(
    "repo_deps",
    {
      description: "Inspect upstream imports and reverse dependents for a file.",
      inputSchema: { relPath: z.string().min(1) },
    },
    async ({ relPath }) => asJsonText(getFileDependencies(relPath))
  );

  server.registerTool(
    "git_context",
    {
      description: "Read current Git branch, HEAD commit, dirty code vs data counts, and recent commits.",
      inputSchema: {},
    },
    async () => asJsonText(getGitContext())
  );

  server.registerTool(
    "search_official_docs",
    {
      description: "Search official technical/API docs (Upstox, NSE, Node, React, Three.js, MCP) with source citations.",
      inputSchema: {
        query: z.string().min(2),
        officialOnly: z.boolean().optional(),
        maxResults: z.number().int().min(1).max(8).optional(),
        enrichPages: z.boolean().optional(),
      },
    },
    async ({ query, officialOnly = false, maxResults = 4, enrichPages = false }) =>
      asJsonText(await searchExternalDocumentation({ query, officialOnly, maxResults, enrichPages }))
  );

  server.registerTool(
    "browse_web_obscura",
    {
      description: "Fetch & JS-render public HTTPS documentation or research pages into clean markdown/text/links via Obscura headless browser (SSRF-guarded, anti-bot fail-closed).",
      inputSchema: {
        url: z.string().url().optional(),
        urls: z.array(z.string().url()).max(6).optional(),
        mode: z.enum(["markdown", "text", "links"]).optional(),
        waitUntil: z.enum(["load", "domcontentloaded", "networkidle0", "networkidle2"]).optional(),
        selector: z.string().max(120).optional(),
        allowAnyPublicHttps: z.boolean().optional(),
        maxChars: z.number().int().min(200).max(12000).optional(),
      },
    },
    async ({ url, urls, mode = "markdown", waitUntil = "load", selector = "", allowAnyPublicHttps = false, maxChars = 6000 }) => {
      if (Array.isArray(urls) && urls.length > 0) {
        return asJsonText(await scrapePagesWithObscura(urls, { allowAnyPublicHttps, maxCharsPerPage: maxChars }));
      }
      if (url) {
        return asJsonText(await fetchPageWithObscura(url, { mode, waitUntil, selector, allowAnyPublicHttps, maxChars }));
      }
      return asJsonText(getObscuraStatus());
    }
  );

  server.registerTool("getMarketSnapshot", { description: "Latest index macro, GIFT Nifty, VIX, FII/DII & dataset summary.", inputSchema: { symbol: z.string().optional() } }, async ({ symbol }) => asJsonText(getMarketSnapshot({ symbol })));
  server.registerTool("getDataSourceHealth", { description: "Upstox, NSE, Groww, Moneycontrol & macro API health and errors.", inputSchema: {} }, async () => asJsonText(getDataSourceHealth()));
  server.registerTool("getScannerDiagnostics", { description: "Scanned index signals, regimes, scores, and rejection reasons.", inputSchema: { symbol: z.string().optional() } }, async ({ symbol }) => asJsonText(getScannerDiagnostics({ symbol })));
  server.registerTool("getOrderFlowSnapshot", { description: "5m/1m footprint POC, OFI, OBI, Micro-Price, VPIN & PRE-MOVE WATCH.", inputSchema: { symbol: z.string().optional() } }, async ({ symbol }) => asJsonText(getOrderFlowSnapshot({ symbol })));
  server.registerTool("getLearningState", { description: "Learner loop state, risk guards, and active dataset coverage.", inputSchema: {} }, async () => asJsonText(getLearningState()));
  server.registerTool("getStrategyLeaderboard", { description: "Playbook strategy rankings, PF, win rate, and net PnL.", inputSchema: { symbol: z.string().optional() } }, async ({ symbol }) => asJsonText(getStrategyLeaderboard({ symbol })));
  server.registerTool("getBacktestEvidence", { description: "Recent walk-forward experiment metrics (blind final holdout protected).", inputSchema: { limit: z.number().int().min(1).max(25).optional() } }, async ({ limit }) => asJsonText(getBacktestEvidence({ limit })));
  server.registerTool("getTradeOutcomeMemory", { description: "Closed live trades, sharded trade outcomes & counterfactual memory.", inputSchema: { symbol: z.string().optional(), limit: z.number().int().min(1).max(40).optional() } }, async ({ symbol, limit }) => asJsonText(getTradeOutcomeMemory({ symbol, limit })));
  server.registerTool("getVaultCoverage", { description: "2Y historical Vault progress, round & expiry coverage.", inputSchema: {} }, async () => asJsonText(getVaultCoverage()));
  server.registerTool(
    "getMlSignalReport",
    { description: "Read LightGBM ML sidecar health and latest chronological out-of-sample report.", inputSchema: {} },
    async () => asJsonText({ health: await getMlServiceHealth(), report: getLatestMlReport() })
  );

  server.registerTool(
    "query_market_shard",
    {
      description: "Query multi-JSON sharded records under data/shards/ without loading full archives.",
      inputSchema: {
        namespace: z.string().min(1),
        key: z.string().optional(),
        symbol: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ namespace, key, symbol, limit }) => asJsonText(queryJsonShard(namespace, key || null, { symbol, limit }))
  );

  server.registerTool(
    "query_large_artifact",
    {
      description: "Paginated summary query on large data/*.json market files.",
      inputSchema: {
        artifactName: z.string().min(1),
        symbol: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async ({ artifactName, symbol, limit }) => asJsonText(queryLargeMarketArtifact(artifactName, { symbol, limit }))
  );

  server.registerTool(
    "get_engineering_tasks",
    {
      description: "List engineering tasks or read details/diff of a specific taskId.",
      inputSchema: { taskId: z.string().optional() },
    },
    async ({ taskId }) => asJsonText(taskId ? getEngineeringTask(taskId) : listEngineeringTasks(20))
  );

  return server;
}

const isDirectEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectEntry) {
  const srv = createTradingAgentMcpServer();
  const transport = new StdioServerTransport();
  await srv.connect(transport);
}
