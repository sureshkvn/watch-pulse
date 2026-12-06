/**
 * watch-experience-mcp: the upper tier that Claude and ChatGPT see.
 *
 * Product-level primitives: board tools, the board MCP App, a catalog resource
 * and a model resource template. It routes each tool to one of two paths:
 *   - pass-through (show_sales_trend, get_model_card): fixed template, no LLM
 *   - agentic (ask_store): the Claude agent plans and composes
 * Either way, numbers come from commerce-system-mcp, never from a model.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  BOARD_META_KEY,
  BOARD_RESOURCE_URI,
  CONDITIONS,
  PERIODS,
  type BoardSpec,
  type TopModelsResult,
  type TraceStep,
  type WatchModel,
} from "@watch-pulse/contracts";
import { composeBoard, summarizeBoard } from "./composer.js";
import { runAgent } from "./agent.js";
import { callSystemTool } from "./systemClient.js";

const PORT = Number(process.env.EXPERIENCE_MCP_PORT ?? 4300);
const here = dirname(fileURLToPath(import.meta.url));
const BOARD_HTML_PATH = process.env.BOARD_HTML_PATH ?? resolve(here, "../../board-ui/dist/index.html");

// Boards live in memory for the demo, so the app can fetch them by ID.
const boards = new Map<string, BoardSpec>();

function boardHtml(): string {
  if (existsSync(BOARD_HTML_PATH)) return readFileSync(BOARD_HTML_PATH, "utf8");
  return `<!doctype html><html><body style="font-family:sans-serif;padding:16px">
    <p>Board UI not built. Run <code>npm run build:ui</code> and restart watch-experience-mcp.</p></body></html>`;
}

/** Tool result with three channels: summary text, compact structured content, full board in _meta for the app. */
function boardResult(board: BoardSpec) {
  boards.set(board.board_id, board);
  return {
    content: [{ type: "text" as const, text: summarizeBoard(board) }],
    structuredContent: { board_id: board.board_id, title: board.title, path: board.path },
    _meta: { [BOARD_META_KEY]: board },
  };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

async function modelCard(modelId: string) {
  const trace: TraceStep[] = [];
  const [profile, top] = await Promise.all([
    callSystemTool<WatchModel>("catalog_get_model", { model_id: modelId }, trace),
    callSystemTool<TopModelsResult>("sales_top_models", { period: "2026-Q3", metric: "revenue", limit: 10 }, trace),
  ]);
  const sales = top.rows.find((r) => r.model_id === modelId);
  return {
    ...profile,
    sales_2026_q3: sales ? { net_revenue: sales.net_revenue, units: sales.units, change_pct_vs_q2: sales.change_pct } : null,
  };
}

const INSTRUCTIONS = `Watch Pulse answers questions about Mainspring & Co., a North American watch store (2026-Q2 and 2026-Q3 data).
- For a revenue trend or headline KPIs, call show_sales_trend.
- For any other analytical question (which models, why, comparisons by condition), call ask_store with the user's question in their words.
- Answer from the summary each tool returns. Do not compute or estimate numbers yourself.
- Watch models are addressable as resources: watchstore://models/{model_id}.`;

function buildServer(): McpServer {
  const server = new McpServer({ name: "watch-experience-mcp", title: "Watch Pulse", version: "0.1.0" }, { instructions: INSTRUCTIONS });

  // ---- Pass-through path: a known view, filled from a fixed template. No LLM.
  registerAppTool(
    server,
    "show_sales_trend",
    {
      title: "Show sales trend",
      description:
        "Show the weekly net revenue trend with headline KPIs (net revenue, units, average order value) for a quarter, compared with the prior quarter. Optionally filter by condition (new, pre-owned, vintage).",
      inputSchema: {
        period: z.enum(PERIODS).default("2026-Q3").describe("Quarter; defaults to 2026-Q3"),
        condition: z.enum(CONDITIONS).optional().describe("Optional: new, pre-owned or vintage"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: BOARD_RESOURCE_URI } },
    },
    async ({ period, condition }) => {
      try {
        const trace: TraceStep[] = [{ tier: "experience", action: "route", detail: "show_sales_trend → pass-through template" }];
        const board = await composeBoard({
          title: `Sales trend, ${period}${condition ? ` · ${condition}` : ""}`,
          path: "pass-through",
          requests: [
            { component: "KpiRow", period, condition },
            { component: "TrendChart", period, condition, compare_to_prior: true },
          ],
          trace,
        });
        return boardResult(board);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---- Agentic path: an open question, planned and composed by the agent.
  registerAppTool(
    server,
    "ask_store",
    {
      title: "Ask the store",
      description:
        "Answer an open analytical question about the watch store (top models, vintage vs new, what drove a change) with a composed board. Pass the user's question in their words.",
      inputSchema: { question: z.string().min(3).max(1000).describe("The user's question, in their words") },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: BOARD_RESOURCE_URI } },
    },
    async ({ question }) => {
      try {
        return boardResult(await runAgent(question));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---- App-only: fetch a board by ID (fallback if a host drops _meta).
  registerAppTool(
    server,
    "get_board",
    {
      title: "Get board",
      description: "App only: return a board by ID.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: BOARD_RESOURCE_URI, visibility: ["app"] } },
    },
    async ({ board_id }) => {
      const board = boards.get(board_id);
      if (!board) return errorResult(new Error(`board ${board_id} not found`));
      return { content: [{ type: "text" as const, text: board.title }], structuredContent: { board } };
    },
  );

  // ---- App-only pass-through: model card drill-down.
  registerAppTool(
    server,
    "get_model_card",
    {
      title: "Get model card",
      description: "App only: profile and latest-quarter sales for one watch model.",
      inputSchema: { model_id: z.string() },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: BOARD_RESOURCE_URI, visibility: ["app"] } },
    },
    async ({ model_id }) => {
      try {
        const card = await modelCard(model_id);
        return { content: [{ type: "text" as const, text: JSON.stringify(card) }], structuredContent: { model: card } };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---- MCP App: the board UI, one bundled HTML page.
  registerAppResource(
    server,
    "Watch Pulse board",
    BOARD_RESOURCE_URI,
    { description: "Renders Watch Pulse boards (KPIs, weekly trend, ranked models)." },
    async () => ({
      contents: [
        {
          uri: BOARD_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: boardHtml(),
          _meta: { ui: { prefersBorder: true } },
        },
      ],
    }),
  );

  // ---- Static resource: what can be asked.
  server.registerResource(
    "catalog",
    "watchstore://catalog",
    { title: "Watch Pulse catalog", description: "Periods, conditions and metrics this workspace can answer about.", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              store: "Mainspring & Co.",
              regions: ["US", "CA", "MX"],
              periods: PERIODS,
              conditions: CONDITIONS,
              metrics: [
                { name: "net_revenue", label: "Net revenue", unit: "USD" },
                { name: "units", label: "Units", unit: "count" },
                { name: "average_order_value", label: "Average order value", unit: "USD" },
              ],
              components: ["KpiRow", "TrendChart", "RankedBars"],
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  // ---- Resource template: addressable watch models.
  server.registerResource(
    "watch-model",
    new ResourceTemplate("watchstore://models/{model_id}", {
      list: async () => {
        const { models } = await callSystemTool<{ models: WatchModel[] }>("catalog_list_models", {});
        return {
          resources: models.map((m) => ({
            uri: `watchstore://models/${m.model_id}`,
            name: `${m.name} (${m.reference})`,
            mimeType: "application/json",
          })),
        };
      },
      complete: {
        model_id: async (value) => {
          const { models } = await callSystemTool<{ models: WatchModel[] }>("catalog_list_models", {});
          return models.map((m) => m.model_id).filter((id) => id.startsWith(value));
        },
      },
    }),
    { title: "Watch model", description: "Profile and latest-quarter sales for one watch model.", mimeType: "application/json" },
    async (uri, { model_id }) => {
      const id = Array.isArray(model_id) ? model_id[0] : model_id;
      const card = await modelCard(String(id));
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(card, null, 2) }] };
    },
  );

  return server;
}

const app = express();
app.use(cors({ origin: "*", exposedHeaders: ["Mcp-Session-Id"] }));
app.use(express.json({ limit: "1mb" }));

// Log every request with its status, so host connection problems (4xx) are visible.
app.use((req, res, next) => {
  const rpc = (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body.method : undefined) ?? "-";
  const version = req.get("mcp-protocol-version") ?? "-";
  res.on("finish", () => {
    console.log(`[experience-mcp] ${req.method} ${req.originalUrl} rpc=${rpc} protocol=${version} accept=${req.get("accept") ?? "-"} -> ${res.statusCode}`);
  });
  next();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, board_ui_built: existsSync(BOARD_HTML_PATH) });
});

// Stateless Streamable HTTP: a fresh server and transport per request.
app.post("/mcp", async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[experience-mcp]", err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});

app.all("/mcp", (_req, res) => {
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

app.listen(PORT, () => {
  console.log(`[experience-mcp] listening on http://localhost:${PORT}/mcp`);
  if (!existsSync(BOARD_HTML_PATH)) console.warn(`[experience-mcp] board UI not found at ${BOARD_HTML_PATH}; run npm run build:ui`);
  if (!process.env.ANTHROPIC_API_KEY) console.warn("[experience-mcp] ANTHROPIC_API_KEY not set; ask_store will return an error");
});
