/**
 * The board's trusted component catalog. The agent can only reference these
 * three components by name; the spec carries no code.
 */
import type { KpiData, RankedData, TrendData } from "@watch-pulse/contracts";
import { fmt, pct, tone, usd } from "../format";

export function KpiRow({ data }: { data: KpiData }) {
  return (
    <div className="kpis">
      {data.items.map((k) => (
        <div className="kpi" key={k.label}>
          <div className="label">{k.label}</div>
          <div className="value">{fmt(k.value, k.format)}</div>
          <div className={`delta ${tone(k.change_pct)}`}>
            {pct(k.change_pct)}
            {data.compared_to && k.change_pct !== null ? ` vs ${data.compared_to}` : ""}
          </div>
        </div>
      ))}
    </div>
  );
}

function niceStep(range: number): number {
  const raw = range / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

export function TrendChart({ data }: { data: TrendData }) {
  const W = 640, H = 240, L = 56, R = 16, T = 12, B = 30;
  const all = data.series.flatMap((s) => s.points.map((p) => p.y));
  if (!all.length) return <p className="status">No data.</p>;
  const rawMin = Math.min(...all), rawMax = Math.max(...all);
  const step = niceStep(Math.max(rawMax - rawMin, 1));
  const lo = Math.floor((rawMin * 0.98) / step) * step;
  const hi = Math.ceil((rawMax * 1.02) / step) * step;
  const n = data.series[0].points.length;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo || 1);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  const labelEvery = n > 8 ? 2 : 1;
  const desc = data.series.map((s) => `${s.name}: ${s.points.map((p) => `${p.x} ${usd(p.y)}`).join(", ")}`).join(". ");

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Weekly net revenue. ${desc}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--wp-border)" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--wp-muted)">{usd(t)}</text>
          </g>
        ))}
        {data.series[0].points.map((p, i) =>
          i % labelEvery === 0 ? (
            <text key={p.x} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--wp-muted)">{p.x}</text>
          ) : null,
        )}
        {data.series.map((s) => (
          <g key={s.name}>
            <path
              d={s.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join(" ")}
              fill="none"
              stroke={s.style === "dashed" ? "var(--wp-muted)" : "var(--wp-accent)"}
              strokeWidth={s.style === "dashed" ? 1.5 : 2.5}
              strokeDasharray={s.style === "dashed" ? "5 4" : undefined}
              strokeLinejoin="round"
            />
            {s.style === "solid" &&
              s.points.map((p, i) => (
                <circle key={p.x} cx={x(i)} cy={y(p.y)} r="3" fill="var(--wp-accent)">
                  <title>{`${p.x}: ${usd(p.y)}`}</title>
                </circle>
              ))}
          </g>
        ))}
      </svg>
      <div className="legend">
        {data.series.map((s) => (
          <span key={s.name}>
            <svg width="22" height="6" aria-hidden="true">
              <line x1="0" x2="22" y1="3" y2="3" stroke={s.style === "dashed" ? "var(--wp-muted)" : "var(--wp-accent)"} strokeWidth="2" strokeDasharray={s.style === "dashed" ? "5 4" : undefined} />
            </svg>
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

export function RankedBars({ data, selected, onSelect }: { data: RankedData; selected?: string; onSelect: (id: string, label: string) => void }) {
  const max = Math.max(...data.items.map((i) => i.value), 1);
  return (
    <div className="bars">
      {data.items.map((item) => (
        <button
          type="button"
          key={item.id}
          className={`bar-row${selected === item.id ? " selected" : ""}`}
          onClick={() => onSelect(item.id, item.label)}
          aria-label={`${item.label}, ${fmt(item.value, item.format)}, ${pct(item.change_pct)}. Open model card`}
        >
          <span className="bar-label">
            <span className="name">{item.label}</span>
            <span className="sub">{item.sublabel}</span>
          </span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(item.value / max) * 100}%`, display: "block" }} /></span>
          <span className="num">{fmt(item.value, item.format)}</span>
          <span className={`num ${tone(item.change_pct)}`} style={{ fontSize: 12 }}>{pct(item.change_pct)}</span>
        </button>
      ))}
    </div>
  );
}
