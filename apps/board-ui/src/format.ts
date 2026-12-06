export function usd(v: number): string {
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 10_000) return `$${Math.round(v / 1000)}k`;
  return `$${Math.round(v).toLocaleString("en-US")}`;
}

export function count(v: number): string {
  return Math.round(v).toLocaleString("en-US");
}

export function fmt(v: number, format: "usd" | "count"): string {
  return format === "usd" ? usd(v) : count(v);
}

export function pct(v: number | null): string {
  if (v === null) return "no prior period";
  const s = v > 0 ? "▲ " : v < 0 ? "▼ " : "";
  return `${s}${Math.abs(v).toFixed(1)}%`;
}

export function tone(v: number | null): "up" | "down" | "flat" {
  if (v === null || v === 0) return "flat";
  return v > 0 ? "up" : "down";
}
