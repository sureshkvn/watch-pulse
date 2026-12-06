/**
 * Mock commerce API: stands in for the enterprise systems behind the bottom tier.
 * Only commerce-system-mcp knows its URL and API key.
 */
import express from "express";
import { getModel, MODELS, topModels, weeklyRevenue } from "./fixtures.js";

const PORT = Number(process.env.COMMERCE_API_PORT ?? 4100);
const API_KEY = process.env.COMMERCE_API_KEY ?? "dev-commerce-key";
const PERIODS = new Set(["2026-Q2", "2026-Q3"]);
const CONDITIONS = new Set(["new", "pre-owned", "vintage"]);

const app = express();

app.use((req, res, next) => {
  if (req.path === "/health") return next();
  if (req.header("x-api-key") !== API_KEY) {
    res.status(401).json({ error: "invalid or missing x-api-key" });
    return;
  }
  next();
});

function parsePeriod(v: unknown): "2026-Q2" | "2026-Q3" | null {
  const p = typeof v === "string" ? v : "2026-Q3";
  return PERIODS.has(p) ? (p as "2026-Q2" | "2026-Q3") : null;
}

function parseCondition(v: unknown): "new" | "pre-owned" | "vintage" | undefined | null {
  if (v === undefined || v === "" || v === "all") return undefined;
  return typeof v === "string" && CONDITIONS.has(v) ? (v as "new" | "pre-owned" | "vintage") : null;
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/sales/weekly", (req, res) => {
  const period = parsePeriod(req.query.period);
  const condition = parseCondition(req.query.condition);
  if (!period || condition === null) {
    res.status(400).json({ error: "period must be 2026-Q2 or 2026-Q3; condition must be new, pre-owned or vintage" });
    return;
  }
  res.json({ period, condition: condition ?? "all", currency: "USD", rows: weeklyRevenue(period, condition) });
});

app.get("/sales/top-models", (req, res) => {
  const period = parsePeriod(req.query.period);
  const condition = parseCondition(req.query.condition);
  const metric = req.query.metric === "units" ? "units" : "revenue";
  const limit = Math.min(Math.max(Number(req.query.limit ?? 5) || 5, 1), 10);
  if (!period || condition === null) {
    res.status(400).json({ error: "invalid period or condition" });
    return;
  }
  res.json({ period, metric, condition: condition ?? "all", rows: topModels(period, metric, limit, condition) });
});

app.get("/catalog/models", (_req, res) => {
  res.json({ models: MODELS.map((m) => getModel(m.model_id)) });
});

app.get("/catalog/models/:id", (req, res) => {
  const model = getModel(req.params.id);
  if (!model) {
    res.status(404).json({ error: "model not found" });
    return;
  }
  res.json(model);
});

app.listen(PORT, () => {
  console.log(`[mock-commerce-api] listening on http://localhost:${PORT}`);
});
