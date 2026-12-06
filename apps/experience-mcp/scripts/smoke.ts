/**
 * Smoke test: acts as an MCP host and exercises watch-experience-mcp end to end.
 * Run with all three processes up: npm run smoke
 * ask_store runs only when ANTHROPIC_API_KEY is set.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BOARD_META_KEY, type BoardSpec } from "@watch-pulse/contracts";

const URL_ = process.env.EXPERIENCE_MCP_URL ?? "http://localhost:4300/mcp";

function check(cond: unknown, msg: string) {
  if (!cond) {
    console.error(`FAIL  ${msg}`);
    process.exitCode = 1;
  } else console.log(`ok    ${msg}`);
}

const client = new Client({ name: "watch-pulse-smoke", version: "0.1.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(URL_)));

const { tools } = await client.listTools();
const names = tools.map((t) => t.name);
check(["show_sales_trend", "ask_store", "get_board", "get_model_card"].every((n) => names.includes(n)), `tools listed: ${names.join(", ")}`);
const trendTool = tools.find((t) => t.name === "show_sales_trend");
check((trendTool?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri === "ui://watch/board", "show_sales_trend links ui://watch/board");
const appOnly = tools.find((t) => t.name === "get_model_card");
check(JSON.stringify(appOnly?._meta).includes('"app"'), "get_model_card is app-only");

const { resources } = await client.listResources();
check(resources.some((r) => r.uri === "ui://watch/board"), "ui://watch/board listed");
check(resources.some((r) => r.uri === "watchstore://catalog"), "watchstore://catalog listed");
check(resources.some((r) => r.uri.startsWith("watchstore://models/")), "model resources listed from the template");
const { resourceTemplates } = await client.listResourceTemplates();
check(resourceTemplates.some((t) => t.uriTemplate === "watchstore://models/{model_id}"), "resource template watchstore://models/{model_id}");

const ui = await client.readResource({ uri: "ui://watch/board" });
const uiText = (ui.contents[0] as { text?: string }).text ?? "";
check(ui.contents[0].mimeType === "text/html;profile=mcp-app" && uiText.length > 10_000, `board app served (${uiText.length} bytes)`);

// Pass-through path
const t0 = Date.now();
const trend = await client.callTool({ name: "show_sales_trend", arguments: { period: "2026-Q3" } });
const board = (trend._meta as Record<string, unknown>)?.[BOARD_META_KEY] as BoardSpec;
check(!trend.isError && board?.path === "pass-through", `show_sales_trend → pass-through board in ${Date.now() - t0} ms`);
check(board?.components.map((c) => c.component).join(",") === "KpiRow,TrendChart", "board has KpiRow and TrendChart");
console.log("      summary:", (trend.content as { text: string }[])[0].text.split("\n").slice(0, 2).join(" | "));
check(!board.trace.some((s) => s.tier === "agent"), "no agent step on the pass-through path");

const fetched = await client.callTool({ name: "get_board", arguments: { board_id: board.board_id } });
check((fetched.structuredContent as { board?: BoardSpec })?.board?.board_id === board.board_id, "get_board returns the same board");

const vintage = await client.callTool({ name: "show_sales_trend", arguments: { period: "2026-Q3", condition: "vintage" } });
check(!vintage.isError, "show_sales_trend with condition=vintage");

const model = await client.readResource({ uri: "watchstore://models/heuer-carrera-2447" });
const m = JSON.parse((model.contents[0] as { text: string }).text);
check(m.reference === "2447" && m.sales_2026_q3?.units === 14, "resource template read: Heuer Carrera 2447");

const cardRes = await client.callTool({ name: "get_model_card", arguments: { model_id: "seiko-6139-pogue" } });
check((cardRes.structuredContent as { model?: { name: string } })?.model?.name === "Seiko 6139 Pogue", "get_model_card: Seiko 6139");

// Agentic path
if (process.env.ANTHROPIC_API_KEY) {
  const t1 = Date.now();
  const asked = await client.callTool({
    name: "ask_store",
    arguments: { question: "Which watches drove Q3 growth, and how did vintage do?" },
  });
  const b = (asked._meta as Record<string, unknown>)?.[BOARD_META_KEY] as BoardSpec | undefined;
  check(!asked.isError && b?.path === "agent", `ask_store → agent board in ${Date.now() - t1} ms`);
  if (b) {
    console.log("      components:", b.components.map((c) => `${c.component}(${c.title})`).join(", "));
    console.log("      trace:", b.trace.map((s) => `${s.tier}:${s.action}`).join(" → "));
  } else console.log("      error:", (asked.content as { text: string }[])[0]?.text);
} else {
  console.log("skip  ask_store (set ANTHROPIC_API_KEY to test the agent path)");
}

await client.close();
