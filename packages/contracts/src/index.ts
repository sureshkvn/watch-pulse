/**
 * Shared contracts for Watch Pulse.
 *
 * The board format is an A2UI-style subset: a flat list of components that
 * reference entries in a separate data model by `dataRef`. The board UI renders
 * it with its own trusted component catalog. Swap in the official A2UI
 * renderer (@a2ui/react) later by mapping these three components to it.
 */

export const PERIODS = ["2026-Q2", "2026-Q3"] as const;
export type Period = (typeof PERIODS)[number];

export const CONDITIONS = ["new", "pre-owned", "vintage"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const PRIOR_PERIOD: Record<Period, Period | null> = {
  "2026-Q2": null,
  "2026-Q3": "2026-Q2",
};

// ---------- Bottom tier: what the commerce API / system MCP return ----------

export interface WeeklyRevenueRow {
  week_start: string; // ISO date
  net_revenue: number; // USD
  units: number;
}

export interface WeeklyRevenueResult {
  period: Period;
  condition: Condition | "all";
  currency: "USD";
  rows: WeeklyRevenueRow[];
}

export interface TopModelRow {
  model_id: string;
  name: string;
  brand: string;
  reference: string;
  condition: Condition;
  net_revenue: number;
  units: number;
  change_pct: number; // vs prior period, percent
}

export interface TopModelsResult {
  period: Period;
  metric: "revenue" | "units";
  condition: Condition | "all";
  rows: TopModelRow[];
}

export interface WatchModel {
  model_id: string;
  name: string;
  brand: string;
  reference: string;
  movement: string;
  complication: string | null;
  condition: Condition;
  year: number | null;
  price_band: string;
  on_hand: number;
}

// ---------- Experience tier: component requests (bindings) ----------

/**
 * What a caller (the fixed template or the agent) asks for. It names a
 * component and its data binding, never the numbers. The composer resolves
 * bindings by calling the system MCP tools, so every number on a board comes
 * from a tool result.
 */
export type ComponentRequest =
  | { component: "KpiRow"; title?: string; period: Period; condition?: Condition }
  | { component: "TrendChart"; title?: string; period: Period; condition?: Condition; compare_to_prior?: boolean }
  | { component: "RankedBars"; title?: string; period: Period; metric: "revenue" | "units"; limit?: number; condition?: Condition };

export type ComponentType = ComponentRequest["component"];

// ---------- Board spec (A2UI-style subset) ----------

export interface KpiItem {
  label: string;
  value: number;
  format: "usd" | "count";
  change_pct: number | null;
}

export interface KpiData {
  period: Period;
  compared_to: Period | null;
  items: KpiItem[];
}

export interface TrendSeries {
  name: string;
  style: "solid" | "dashed";
  points: { x: string; y: number }[];
}

export interface TrendData {
  unit: "usd";
  series: TrendSeries[];
}

export interface RankedItem {
  id: string;
  label: string;
  sublabel: string;
  value: number;
  format: "usd" | "count";
  change_pct: number;
}

export interface RankedData {
  items: RankedItem[];
}

export interface BoardComponent {
  id: string;
  component: ComponentType;
  title: string;
  dataRef: string;
}

export interface TraceStep {
  tier: "experience" | "agent" | "system";
  action: string;
  detail?: string;
  ms?: number;
}

export interface BoardSpec {
  protocol: "a2ui-subset/0.1";
  board_id: string;
  title: string;
  path: "pass-through" | "agent";
  components: BoardComponent[];
  dataModel: Record<string, KpiData | TrendData | RankedData>;
  narrative?: string;
  trace: TraceStep[];
  generated_at: string;
}

/** Key under which the full board travels in a tool result's `_meta` (UI channel). */
export const BOARD_META_KEY = "watch-pulse/board";

export const BOARD_RESOURCE_URI = "ui://watch/board";
