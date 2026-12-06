/**
 * Deterministic sample data for Mainspring & Co., a North American watch store.
 * Figures are illustrative and fixed, so demos repeat exactly.
 */

type Period = "2026-Q2" | "2026-Q3";
type Condition = "new" | "pre-owned" | "vintage";

export interface ModelFixture {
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
  q3: { net_revenue: number; units: number };
  change_pct: number; // Q3 vs Q2
}

export const MODELS: ModelFixture[] = [
  { model_id: "omega-speedmaster-31130", name: "Omega Speedmaster Professional", brand: "Omega", reference: "311.30.42.30.01.005", movement: "Manual-wind", complication: "Chronograph", condition: "pre-owned", year: 2019, price_band: "$5k-$7k", on_hand: 9, q3: { net_revenue: 377600, units: 64 }, change_pct: 6 },
  { model_id: "tudor-bb58", name: "Tudor Black Bay 58", brand: "Tudor", reference: "M79030N", movement: "Automatic", complication: null, condition: "new", year: 2026, price_band: "$4k-$5k", on_hand: 14, q3: { net_revenue: 295200, units: 72 }, change_pct: 4 },
  { model_id: "grand-seiko-sbga211", name: "Grand Seiko Snowflake", brand: "Grand Seiko", reference: "SBGA211", movement: "Spring Drive", complication: null, condition: "pre-owned", year: 2021, price_band: "$4k-$6k", on_hand: 2, q3: { net_revenue: 198850, units: 41 }, change_pct: 11 },
  { model_id: "rolex-sub-5513", name: "Rolex Submariner", brand: "Rolex", reference: "5513", movement: "Automatic", complication: null, condition: "vintage", year: 1978, price_band: "$14k-$16k", on_hand: 3, q3: { net_revenue: 162800, units: 11 }, change_pct: 3 },
  { model_id: "hamilton-khaki-field", name: "Hamilton Khaki Field Mechanical", brand: "Hamilton", reference: "H69439931", movement: "Manual-wind", complication: null, condition: "new", year: 2026, price_band: "Under $1k", on_hand: 48, q3: { net_revenue: 162750, units: 310 }, change_pct: 2 },
  { model_id: "heuer-carrera-2447", name: "Heuer Carrera", brand: "Heuer", reference: "2447", movement: "Manual-wind", complication: "Chronograph", condition: "vintage", year: 1966, price_band: "$9k-$11k", on_hand: 4, q3: { net_revenue: 134400, units: 14 }, change_pct: -9 },
  { model_id: "seiko-6139-pogue", name: "Seiko 6139 Pogue", brand: "Seiko", reference: "6139-6002", movement: "Automatic", complication: "Chronograph", condition: "vintage", year: 1972, price_band: "$1k-$1.5k", on_hand: 6, q3: { net_revenue: 101200, units: 88 }, change_pct: 22 },
  { model_id: "longines-legend-diver", name: "Longines Legend Diver", brand: "Longines", reference: "L3.774.4", movement: "Automatic", complication: null, condition: "new", year: 2026, price_band: "$2k-$3k", on_hand: 11, q3: { net_revenue: 100700, units: 38 }, change_pct: -3 },
  { model_id: "zenith-a386", name: "Zenith El Primero", brand: "Zenith", reference: "A386", movement: "Automatic", complication: "Chronograph", condition: "vintage", year: 1969, price_band: "$7k-$8k", on_hand: 2, q3: { net_revenue: 64800, units: 9 }, change_pct: -14 },
  { model_id: "ug-polerouter", name: "Universal Genève Polerouter", brand: "Universal Genève", reference: "204610", movement: "Micro-rotor automatic", complication: null, condition: "vintage", year: 1958, price_band: "$2k-$3k", on_hand: 5, q3: { net_revenue: 52900, units: 23 }, change_pct: 17 },
];

/**
 * Weekly shape of demand (relative weights), 13 weeks per quarter. The weekly
 * series is the quarter's model totals spread over this shape, so weekly,
 * per-condition and per-model views always add up to the same numbers.
 */
const WEEK_SHAPE: Record<Period, number[]> = {
  "2026-Q2": [115, 117, 119, 118, 120, 122, 121, 119, 121, 123, 120, 122, 124],
  "2026-Q3": [118, 121, 126, 119, 124, 131, 128, 122, 127, 135, 129, 133, 138],
};

const FIRST_WEEK: Record<Period, string> = { "2026-Q2": "2026-04-06", "2026-Q3": "2026-07-06" };

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A model's revenue and units in a period; Q2 is backed out of the Q3 change. */
function modelPeriod(m: ModelFixture, period: Period) {
  const factor = period === "2026-Q3" ? 1 : 1 / (1 + m.change_pct / 100);
  return { net_revenue: Math.round(m.q3.net_revenue * factor), units: Math.round(m.q3.units * factor) };
}

/** Spread an integer total over the week shape, keeping the exact total. */
function spread(total: number, shape: number[]): number[] {
  const sum = shape.reduce((a, b) => a + b, 0);
  const raw = shape.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rest > 0; k++, rest--) out[order[k % order.length][1]] += 1;
  return out;
}

export function weeklyRevenue(period: Period, condition?: Condition) {
  const models = MODELS.filter((m) => !condition || m.condition === condition).map((m) => modelPeriod(m, period));
  const revenue = spread(models.reduce((a, m) => a + m.net_revenue, 0), WEEK_SHAPE[period]);
  const units = spread(models.reduce((a, m) => a + m.units, 0), WEEK_SHAPE[period]);
  return revenue.map((r, i) => ({ week_start: addDays(FIRST_WEEK[period], i * 7), net_revenue: r, units: units[i] }));
}

export function topModels(period: Period, metric: "revenue" | "units", limit: number, condition?: Condition) {
  const rows = MODELS.filter((m) => !condition || m.condition === condition).map((m) => {
    const p = modelPeriod(m, period);
    return {
      model_id: m.model_id,
      name: m.name,
      brand: m.brand,
      reference: m.reference,
      condition: m.condition,
      net_revenue: p.net_revenue,
      units: p.units,
      // Q2 has no prior period in this dataset, so its change is reported as 0.
      change_pct: period === "2026-Q3" ? m.change_pct : 0,
    };
  });
  rows.sort((a, b) => (metric === "revenue" ? b.net_revenue - a.net_revenue : b.units - a.units));
  return rows.slice(0, limit);
}

export function getModel(modelId: string) {
  const m = MODELS.find((x) => x.model_id === modelId);
  if (!m) return undefined;
  const { q3: _q3, change_pct: _c, ...profile } = m;
  return profile;
}
