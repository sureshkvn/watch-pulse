/**
 * Watch Pulse board: an MCP App that renders A2UI-style board specs.
 *
 * Shows the MCP Apps bridge in action:
 *  - tool input and tool result notifications from the host
 *  - app-initiated server calls (get_board, get_model_card)
 *  - reading a resource template from the app (watchstore://models/{id})
 *  - sending a follow-up message into the conversation
 */
import { useCallback, useState } from "react";
import { useApp, useHostStyles, type App as McpApp } from "@modelcontextprotocol/ext-apps/react";
import {
  BOARD_META_KEY,
  type BoardSpec,
  type KpiData,
  type RankedData,
  type TrendData,
} from "@watch-pulse/contracts";
import { KpiRow, RankedBars, TrendChart } from "./components/catalog";
import { pct, tone, usd } from "./format";

type ModelCard = {
  model_id: string;
  name: string;
  brand: string;
  reference: string;
  movement: string;
  complication: string | null;
  condition: string;
  year: number | null;
  price_band: string;
  on_hand: number;
  sales_2026_q3: { net_revenue: number; units: number; change_pct_vs_q2: number } | null;
};

type ToolResult = {
  isError?: boolean;
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
};

function textOf(r: ToolResult): string {
  return (r.content ?? []).map((c) => c.text ?? "").join(" ");
}

export function App() {
  const [board, setBoard] = useState<BoardSpec | null>(null);
  const [status, setStatus] = useState("Waiting for a board…");
  const [error, setError] = useState<string | null>(null);
  const [card, setCard] = useState<{ data: ModelCard; via: string } | null>(null);
  const [selected, setSelected] = useState<string | undefined>();

  const handleResult = useCallback(async (app: McpApp, result: ToolResult) => {
    if (result.isError) {
      setError(textOf(result) || "The tool returned an error.");
      return;
    }
    setError(null);
    setCard(null);
    setSelected(undefined);
    // Preferred: the full board arrives in _meta (UI channel).
    const fromMeta = result._meta?.[BOARD_META_KEY] as BoardSpec | undefined;
    if (fromMeta) {
      setBoard(fromMeta);
      return;
    }
    // Fallback: fetch it by ID through an app-only tool.
    const boardId = result.structuredContent?.board_id as string | undefined;
    if (!boardId) return;
    setStatus("Loading board…");
    const res = (await app.callServerTool({ name: "get_board", arguments: { board_id: boardId } })) as ToolResult;
    if (res.isError) setError(textOf(res));
    else setBoard(res.structuredContent?.board as BoardSpec);
  }, []);

  const { app, error: connectError } = useApp({
    appInfo: { name: "Watch Pulse board", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (a) => {
      a.ontoolinput = (params) => {
        const args = (params as { arguments?: Record<string, unknown> }).arguments ?? {};
        setStatus(args.question ? `Building a board for: “${String(args.question)}”` : "Building board…");
        setBoard(null);
      };
      a.ontoolresult = (params) => {
        void handleResult(a, params as ToolResult);
      };
    },
  });
  useHostStyles(app, app?.getHostContext());

  const openModel = useCallback(
    async (id: string) => {
      if (!app) return;
      setSelected(id);
      // Resource template read from the app; tool call as a fallback.
      try {
        const res = await app.readServerResource({ uri: `watchstore://models/${id}` });
        const first = res.contents?.[0] as { text?: string } | undefined;
        if (first?.text) {
          setCard({ data: JSON.parse(first.text) as ModelCard, via: `resource watchstore://models/${id}` });
          return;
        }
      } catch {
        /* host may not support resource reads from apps; fall back to the tool */
      }
      const res = (await app.callServerTool({ name: "get_model_card", arguments: { model_id: id } })) as ToolResult;
      if (res.isError) setError(textOf(res));
      else setCard({ data: res.structuredContent?.model as ModelCard, via: "tool get_model_card" });
    },
    [app],
  );

  const ask = useCallback(
    async (text: string) => {
      if (!app) return;
      await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
    },
    [app],
  );

  if (connectError) return <p className="status error">Could not connect to the host: {connectError.message}</p>;
  if (error) return <p className="status error">{error}</p>;
  if (!board) return <p className="status">{status}</p>;

  return (
    <div className="board">
      <div className="board-head">
        <h2 className="board-title">{board.title}</h2>
        <span className={`badge ${board.path === "agent" ? "agent" : "pass"}`}>
          {board.path === "agent" ? "Composed by agent" : "Pass-through template · no LLM"}
        </span>
      </div>

      {board.components.map((c) => {
        const data = board.dataModel[c.dataRef];
        return (
          <section className="card" key={c.id}>
            <h3>{c.title}</h3>
            {c.component === "KpiRow" && <KpiRow data={data as KpiData} />}
            {c.component === "TrendChart" && <TrendChart data={data as TrendData} />}
            {c.component === "RankedBars" && (
              <RankedBars data={data as RankedData} selected={selected} onSelect={(id) => void openModel(id)} />
            )}
          </section>
        );
      })}

      {card && (
        <section className="card" aria-live="polite">
          <h3>
            {card.data.name} · {card.data.reference}
          </h3>
          <dl className="model-card">
            <div><dt>Brand</dt><dd>{card.data.brand}</dd></div>
            <div><dt>Condition</dt><dd>{card.data.condition}{card.data.year ? ` · ${card.data.year}` : ""}</dd></div>
            <div><dt>Movement</dt><dd>{card.data.movement}{card.data.complication ? ` · ${card.data.complication}` : ""}</dd></div>
            <div><dt>Price band</dt><dd>{card.data.price_band}</dd></div>
            <div><dt>On hand</dt><dd>{card.data.on_hand}</dd></div>
            {card.data.sales_2026_q3 && (
              <div>
                <dt>2026-Q3 net revenue</dt>
                <dd>
                  {usd(card.data.sales_2026_q3.net_revenue)}{" "}
                  <span className={tone(card.data.sales_2026_q3.change_pct_vs_q2)}>{pct(card.data.sales_2026_q3.change_pct_vs_q2)}</span>
                </dd>
              </div>
            )}
          </dl>
          <p style={{ fontSize: 11, color: "var(--wp-muted)", margin: "10px 0" }}>Loaded via {card.via}</p>
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => void ask(`Is the ${card.data.name} (watchstore://models/${card.data.model_id}) worth restocking?`)}
            >
              Ask about restocking
            </button>
          </div>
        </section>
      )}

      {board.narrative && <p className="narrative">{board.narrative}</p>}

      {board.path === "pass-through" && (
        <div className="actions">
          <button type="button" className="btn" onClick={() => void ask("Which watches drove that growth, and how did vintage do?")}>
            Which watches drove this?
          </button>
        </div>
      )}

      <details className="trace">
        <summary>How this board was built ({board.trace.length} steps)</summary>
        <ol>
          {board.trace.map((t, i) => (
            <li key={i}>
              <strong>{t.tier}</strong> · {t.action}
              {t.detail ? <> · <code>{t.detail}</code></> : null}
              {t.ms !== undefined ? ` · ${t.ms} ms` : ""}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
