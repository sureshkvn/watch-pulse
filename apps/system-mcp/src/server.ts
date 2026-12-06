/**
 * commerce-system-mcp: the bottom tier.
 *
 * Deterministic, typed tools over the commerce API. It is the only component
 * that holds the API's URL and key. No reasoning happens here.
 *
 * Tool names use underscores (not dots) so they are valid as Claude tool names
 * when the agent passes them through.
 */
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { CONDITIONS, PERIODS } from "@watch-pulse/contracts";

const PORT = Number(process.env.SYSTEM_MCP_PORT ?? 4200);
const API_BASE = process.env.COMMERCE_API_URL ?? "http://localhost:4100";
const API_KEY = process.env.COMMERCE_API_KEY ?? "dev-commerce-key";

async function callApi(path: string): Promise<unknown> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { "x-api-key": API_KEY } });
  const body = await res.json();
  if (!res.ok) throw new Error(`commerce API ${res.status}: ${JSON.stringify(body)}`);
  return body;
}

function ok(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function fail(err: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
}

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "commerce-system-mcp", version: "0.1.0" },
    { instructions: "Internal system tools over the Mainspring commerce API. Deterministic; returns raw rows." },
  );

  server.registerTool(
    "sales_weekly_revenue",
    {
      title: "Weekly net revenue",
      description:
        "Weekly net revenue (USD) and units for a quarter, optionally filtered by watch condition. Periods: 2026-Q2, 2026-Q3.",
      inputSchema: {
        period: z.enum(PERIODS).describe("Quarter, e.g. 2026-Q3"),
        condition: z.enum(CONDITIONS).optional().describe("Optional: new, pre-owned or vintage"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async ({ period, condition }) => {
      try {
        const q = new URLSearchParams({ period, ...(condition ? { condition } : {}) });
        return ok(await callApi(`/sales/weekly?${q}`));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "sales_top_models",
    {
      title: "Top watch models",
      description:
        "Top watch models for a quarter, ranked by net revenue or units, with change vs the prior quarter in percent. Optionally filtered by condition.",
      inputSchema: {
        period: z.enum(PERIODS),
        metric: z.enum(["revenue", "units"]).default("revenue"),
        limit: z.number().int().min(1).max(10).default(5),
        condition: z.enum(CONDITIONS).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async ({ period, metric, limit, condition }) => {
      try {
        const q = new URLSearchParams({ period, metric, limit: String(limit), ...(condition ? { condition } : {}) });
        return ok(await callApi(`/sales/top-models?${q}`));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "catalog_get_model",
    {
      title: "Watch model profile",
      description: "Profile of one watch model: brand, reference, movement, complication, condition, year, price band, units on hand.",
      inputSchema: { model_id: z.string().describe("Model ID, e.g. heuer-carrera-2447") },
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async ({ model_id }) => {
      try {
        return ok(await callApi(`/catalog/models/${encodeURIComponent(model_id)}`));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "catalog_list_models",
    {
      title: "List watch models",
      description: "All watch model profiles in the catalog.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
    },
    async () => {
      try {
        return ok(await callApi(`/catalog/models`));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

const app = express();
app.use(express.json());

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
    console.error("[system-mcp]", err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});

app.all("/mcp", (_req, res) => {
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`[system-mcp] listening on http://127.0.0.1:${PORT}/mcp (internal only)`);
});
