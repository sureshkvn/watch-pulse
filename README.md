# Watch Pulse: a tiered MCP prototype

A small prototype of a **tiered MCP architecture with agentic reasoning in the middle**, using a North American watch store (Mainspring & Co.) as the example. It shows what an **experience-layer MCP server** can do in Claude: MCP Apps, an A2UI-style board contract, resource templates, and two analytics visualizations. Each tool either **passes through** to the system layer or **routes through an agent**.

```
 Claude (host)
   │  MCP + MCP Apps
   ▼
 watch-experience-mcp      :4300  ← the only server Claude sees
   ├─ show_sales_trend ── pass-through: fixed template, no LLM ──┐
   └─ ask_store ───────── agent (Claude) plans, composes board ──┤
                                                                 ▼
 commerce-system-mcp       :4200  internal only (127.0.0.1); holds the API key
   │  REST + x-api-key
   ▼
 mock-commerce-api         :4100  stands in for enterprise systems
```

## What each tier does

| Tier | Module | Does | Never does |
| --- | --- | --- | --- |
| MCP App | `apps/board-ui` | Renders boards with three trusted components: `KpiRow`, `TrendChart`, `RankedBars`; drills into model cards; posts follow-ups to the chat | Fetch data on its own or run code from the server |
| Experience MCP | `apps/experience-mcp` | Product-level tools and resources; routes each tool to pass-through or agent; composes boards | Expose system tools to the host |
| Agent | `apps/experience-mcp/src/agent.ts` | Claude tool loop: looks at data through system tools, then picks components and their bindings | Supply numbers: the composer fills every number from system tool results |
| System MCP | `apps/system-mcp` | Four typed, deterministic tools over the commerce API | Reason |
| Mock API | `apps/mock-commerce-api` | Deterministic fixtures behind an API key | — |

### Experience-layer primitives

| Primitive | Kind | Path |
| --- | --- | --- |
| `show_sales_trend(period, condition?)` | Tool, linked to `ui://watch/board` | Pass-through: KPIs and weekly trend from a fixed template |
| `ask_store(question)` | Tool, linked to `ui://watch/board` | Agentic: Claude composes up to three components |
| `get_board(board_id)` | App-only tool | Fallback if a host drops `_meta` |
| `get_model_card(model_id)` | App-only tool | Pass-through drill-down |
| `ui://watch/board` | MCP App resource (`text/html;profile=mcp-app`) | Single-file React bundle |
| `watchstore://catalog` | Resource | What can be asked |
| `watchstore://models/{model_id}` | Resource template, with list and completion | Profile plus latest-quarter sales |

### The three data channels in a board result

- `content` (text): a short summary for Claude, with numbers copied from the board.
- `structuredContent`: `board_id`, `title`, `path`; kept small.
- `_meta["watch-pulse/board"]`: the full board spec for the app.

### Board format

`packages/contracts` defines an **A2UI-style subset**: components that reference a separate data model by `dataRef`, rendered by the app's own catalog. It is intentionally small. To adopt the official renderer, map the three components to an `@a2ui/react` catalog and translate the spec to A2UI messages; the tiers don't change.

## Run it locally

Requires Node 22+.

```bash
npm install
cp .env.example .env          # add your ANTHROPIC_API_KEY
npm run dev                   # builds the board UI, starts all three processes
npm run smoke                 # in another terminal: end-to-end checks
```

`npm run smoke` acts as an MCP host. It lists tools and resources, reads the app and a model resource, calls both paths and checks the results. `ask_store` is tested only when `ANTHROPIC_API_KEY` is set.

To look at the server interactively, use MCPJam Inspector or the MCP Inspector, pointed at `http://localhost:4300/mcp` (Streamable HTTP).

## Test in Claude

Claude reaches remote MCP servers over public HTTPS, so expose **only** the experience server through a tunnel:

```bash
npx cloudflared tunnel --url http://localhost:4300
# or: ngrok http 4300
```

Then in Claude: **Settings → Connectors → Add custom connector**, enter `https://<your-tunnel>/mcp`, and enable it in a chat. The menu path may differ slightly by plan and app. The server is authless for the demo; don't connect real data until OAuth is added.

### Demo script

1. **"Show me the Q3 revenue trend."** Claude calls `show_sales_trend`. The board shows KPIs and the weekly line (with Q2 dashed), badged *Pass-through template · no LLM*.
2. Click **Which watches drove this?** in the board, or type: **"Which watches drove that growth, and how did vintage do?"** Claude calls `ask_store`, and the agent composes a board, badged *Composed by agent*. Open **How this board was built** to see the agent turns and system calls.
3. **Click a model bar**, such as the Seiko 6139. The app reads `watchstore://models/seiko-6139-pogue` (resource template) and shows the model card. Click **Ask about restocking** to post a follow-up into the chat.

## Configuration

| Variable | Used by | Default |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | experience-mcp (agent) | required for `ask_store` |
| `CLAUDE_MODEL` | experience-mcp | `claude-sonnet-5-5` |
| `COMMERCE_API_URL`, `COMMERCE_API_KEY` | system-mcp only | `http://localhost:4100`, `dev-commerce-key` |
| `SYSTEM_MCP_URL` | experience-mcp only | `http://127.0.0.1:4200/mcp` |
| `*_PORT` | each process | 4100, 4200, 4300 |
| `BOARD_HTML_PATH` | experience-mcp | `apps/board-ui/dist/index.html` |

## Design notes

- **Numbers never come from a model.** The agent returns component bindings (component, period, condition, metric). `composer.ts` resolves them through system tools. The agent's narrative is dropped if it contains a number that isn't in a tool result, and the drop is recorded in the trace.
- **Pass-through vs agentic is decided per tool** by the experience layer, not by the host model.
- **Internal tool names use underscores** (`sales_top_models`) so they're valid Claude tool names when the agent forwards them.
- **Stateless Streamable HTTP**: a new server and transport per request, so no session state to manage.
- **SDK versions**: `@modelcontextprotocol/sdk` 1.32 with `@modelcontextprotocol/ext-apps` 1.7.5. ext-apps 2.x targets the split SDK v2 packages (`@modelcontextprotocol/server`, `/client`); the server and app APIs used here are similar, so upgrading is mostly import changes.

## Repository layout

```
packages/contracts/        Shared types: system results, component requests, board spec
apps/mock-commerce-api/    Express API with deterministic fixtures (port 4100)
apps/system-mcp/           commerce-system-mcp: 4 typed tools (port 4200, localhost only)
apps/experience-mcp/       watch-experience-mcp: tools, ui:// app, resources, composer, agent (port 4300)
  scripts/smoke.ts         End-to-end checks acting as an MCP host
apps/board-ui/             MCP App: React + ext-apps, built to one HTML file
```
