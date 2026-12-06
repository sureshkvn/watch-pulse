/**
 * Board composer, shared by both paths.
 *
 * It takes component requests (a component plus its data binding) and resolves
 * each binding by calling system tools. Callers never supply numbers: the
 * pass-through path sends a fixed list of requests, the agent sends the list it
 * chose, and in both cases every number comes from a system tool result.
 */
import { randomUUID } from "node:crypto";
import {
  PRIOR_PERIOD,
  type BoardComponent,
  type BoardSpec,
  type ComponentRequest,
  type KpiData,
  type RankedData,
  type TopModelsResult,
  type TraceStep,
  type TrendData,
  type WeeklyRevenueResult,
} from "@watch-pulse/contracts";
import { callSystemTool } from "./systemClient.js";
import { count, pct, usd, weekLabel } from "./format.js";

type Memo = Map<string, Promise<unknown>>;

function memoCall<T>(memo: Memo, trace: TraceStep[], name: string, args: Record<string, unknown>): Promise<T> {
  const key = `${name}:${JSON.stringify(args)}`;
  if (!memo.has(key)) memo.set(key, callSystemTool<T>(name, args, trace));
  return memo.get(key) as Promise<T>;
}

function weekly(memo: Memo, trace: TraceStep[], period: string, condition?: string) {
  return memoCall<WeeklyRevenueResult>(memo, trace, "sales_weekly_revenue", { period, ...(condition ? { condition } : {}) });
}

function change(cur: number, prior: number | undefined): number | null {
  if (prior === undefined || prior === 0) return null;
  return Math.round(((cur - prior) / prior) * 1000) / 10;
}

const sum = (rows: { net_revenue: number; units: number }[]) =>
  rows.reduce((a, r) => ({ revenue: a.revenue + r.net_revenue, units: a.units + r.units }), { revenue: 0, units: 0 });

const conditionLabel = (c?: string) => (c ? ` · ${c}` : "");

async function resolve(req: ComponentRequest, memo: Memo, trace: TraceStep[]): Promise<{ title: string; data: KpiData | TrendData | RankedData }> {
  switch (req.component) {
    case "KpiRow": {
      const prior = PRIOR_PERIOD[req.period];
      const cur = sum((await weekly(memo, trace, req.period, req.condition)).rows);
      const prv = prior ? sum((await weekly(memo, trace, prior, req.condition)).rows) : undefined;
      const aov = cur.units ? cur.revenue / cur.units : 0;
      const prvAov = prv && prv.units ? prv.revenue / prv.units : undefined;
      return {
        title: req.title ?? `Headline metrics, ${req.period}${conditionLabel(req.condition)}`,
        data: {
          period: req.period,
          compared_to: prior,
          items: [
            { label: "Net revenue", value: cur.revenue, format: "usd", change_pct: change(cur.revenue, prv?.revenue) },
            { label: "Units", value: cur.units, format: "count", change_pct: change(cur.units, prv?.units) },
            { label: "Average order value", value: Math.round(aov), format: "usd", change_pct: change(aov, prvAov) },
          ],
        },
      };
    }
    case "TrendChart": {
      const cur = await weekly(memo, trace, req.period, req.condition);
      const labels = cur.rows.map((r) => weekLabel(r.week_start));
      const series: TrendData["series"] = [
        { name: req.period, style: "solid", points: cur.rows.map((r, i) => ({ x: labels[i], y: r.net_revenue })) },
      ];
      const prior = PRIOR_PERIOD[req.period];
      if (req.compare_to_prior && prior) {
        const prv = await weekly(memo, trace, prior, req.condition);
        series.push({
          name: `${prior} (same week)`,
          style: "dashed",
          points: prv.rows.slice(0, labels.length).map((r, i) => ({ x: labels[i], y: r.net_revenue })),
        });
      }
      return { title: req.title ?? `Weekly net revenue, ${req.period}${conditionLabel(req.condition)}`, data: { unit: "usd", series } };
    }
    case "RankedBars": {
      const top = await memoCall<TopModelsResult>(memo, trace, "sales_top_models", {
        period: req.period,
        metric: req.metric,
        limit: req.limit ?? 5,
        ...(req.condition ? { condition: req.condition } : {}),
      });
      return {
        title: req.title ?? `Top models by ${req.metric}, ${req.period}${conditionLabel(req.condition)}`,
        data: {
          items: top.rows.map((r) => ({
            id: r.model_id,
            label: r.name,
            sublabel: `${r.brand} · ref. ${r.reference} · ${r.condition}`,
            value: req.metric === "revenue" ? r.net_revenue : r.units,
            format: req.metric === "revenue" ? "usd" : "count",
            change_pct: r.change_pct,
          })),
        },
      };
    }
  }
}

export async function composeBoard(opts: {
  title: string;
  path: BoardSpec["path"];
  requests: ComponentRequest[];
  narrative?: string;
  trace: TraceStep[];
}): Promise<BoardSpec> {
  const memo: Memo = new Map();
  const started = Date.now();
  const resolved = await Promise.all(opts.requests.map((r) => resolve(r, memo, opts.trace)));
  const components: BoardComponent[] = [];
  const dataModel: BoardSpec["dataModel"] = {};
  opts.requests.forEach((req, i) => {
    const id = `${req.component.toLowerCase()}-${i + 1}`;
    components.push({ id, component: req.component, title: resolved[i].title, dataRef: `/${id}` });
    dataModel[`/${id}`] = resolved[i].data;
  });
  opts.trace.push({ tier: "experience", action: "compose_board", detail: `${components.length} components`, ms: Date.now() - started });
  return {
    protocol: "a2ui-subset/0.1",
    board_id: `brd_${randomUUID().slice(0, 8)}`,
    title: opts.title,
    path: opts.path,
    components,
    dataModel,
    narrative: opts.narrative,
    trace: opts.trace,
    generated_at: new Date().toISOString(),
  };
}

/** Plain-text summary for the host model. Numbers are copied from the board, not recomputed. */
export function summarizeBoard(board: BoardSpec): string {
  const lines: string[] = [`${board.title} (board ${board.board_id}, ${board.path} path).`];
  for (const c of board.components) {
    const d = board.dataModel[c.dataRef];
    if (c.component === "KpiRow") {
      const k = d as KpiData;
      const vs = k.compared_to ? ` vs ${k.compared_to}` : "";
      lines.push(
        `${c.title}: ` +
          k.items.map((i) => `${i.label} ${i.format === "usd" ? usd(i.value) : count(i.value)} (${pct(i.change_pct)}${vs})`).join("; ") +
          ".",
      );
    } else if (c.component === "RankedBars") {
      const r = d as RankedData;
      lines.push(
        `${c.title}: ` +
          r.items
            .slice(0, 3)
            .map((i, n) => `${n + 1}. ${i.label} ${i.format === "usd" ? usd(i.value) : count(i.value)} (${pct(i.change_pct)})`)
            .join("; ") +
          ".",
      );
    } else if (c.component === "TrendChart") {
      const t = d as TrendData;
      const s = t.series[0];
      if (s?.points.length) {
        const peak = s.points.reduce((a, b) => (b.y > a.y ? b : a));
        lines.push(`${c.title}: ${s.points.length} weeks, peak week ${peak.x} at ${usd(peak.y)}.`);
      }
    }
  }
  if (board.narrative) lines.push(board.narrative);
  lines.push("The board is shown to the user. Answer from these figures; do not compute new numbers.");
  return lines.join("\n");
}
