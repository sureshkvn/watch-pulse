/**
 * The middle tier: a small Claude agent behind ask_store.
 *
 * It can look at data through the system tools, then must finish by calling
 * compose_board with up to three component requests. It chooses components and
 * their bindings; the composer fills in the numbers from system tool results.
 * The narrative may only contain numbers that appear verbatim in tool results;
 * otherwise it is dropped.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { CONDITIONS, PERIODS, type BoardSpec, type ComponentRequest, type TraceStep } from "@watch-pulse/contracts";
import { callSystemTool, listSystemTools } from "./systemClient.js";
import { composeBoard } from "./composer.js";

const MODEL = process.env.CLAUDE_MODEL ?? "claude-sonnet-5-5";
const MAX_TURNS = 6;

const SYSTEM_PROMPT = `You are the analytics agent for Mainspring & Co., a watch store that sells only in the US, Canada and Mexico.
You answer one question by building a board from at most three components:
- KpiRow: net revenue, units and average order value for a period, with change vs the prior quarter.
- TrendChart: weekly net revenue for a period, optionally with the prior quarter as a dashed comparison.
- RankedBars: top watch models by revenue or units.
Each component can be filtered by condition: new, pre-owned or vintage.

Data covers two quarters: 2026-Q2 and 2026-Q3. "This quarter", "last quarter" and "Q3" mean 2026-Q3 unless the user says otherwise.

Work like this:
1. Use the system tools to look at the data you need to decide what to show.
2. Finish by calling compose_board exactly once. Choose components and their parameters; you never supply numbers, the board fills them from the data.
3. The narrative is two or three sentences in words that explain what the board shows and why it answers the question. Do not put numbers in it unless you copy them exactly as they appear in tool results; the components display the figures.`;

const COMPOSE_TOOL: Anthropic.Tool = {
  name: "compose_board",
  description: "Finish by composing the board. Choose up to three components and their data bindings. Never include numbers.",
  input_schema: {
    type: "object",
    required: ["title", "components"],
    properties: {
      title: { type: "string", description: "Short board title" },
      narrative: { type: "string", description: "Two or three sentences in words; no invented numbers" },
      components: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        items: {
          type: "object",
          required: ["component", "period"],
          properties: {
            component: { type: "string", enum: ["KpiRow", "TrendChart", "RankedBars"] },
            title: { type: "string" },
            period: { type: "string", enum: [...PERIODS] },
            condition: { type: "string", enum: [...CONDITIONS] },
            metric: { type: "string", enum: ["revenue", "units"], description: "RankedBars only" },
            limit: { type: "integer", minimum: 1, maximum: 10, description: "RankedBars only" },
            compare_to_prior: { type: "boolean", description: "TrendChart only" },
          },
        },
      },
    },
  },
};

const RequestSchema = z.object({
  component: z.enum(["KpiRow", "TrendChart", "RankedBars"]),
  title: z.string().max(80).optional(),
  period: z.enum(PERIODS),
  condition: z.enum(CONDITIONS).optional(),
  metric: z.enum(["revenue", "units"]).optional(),
  limit: z.number().int().min(1).max(10).optional(),
  compare_to_prior: z.boolean().optional(),
});

const ComposeSchema = z.object({
  title: z.string().min(1).max(80),
  narrative: z.string().max(600).optional(),
  components: z.array(RequestSchema).min(1).max(3),
});

function toRequest(r: z.infer<typeof RequestSchema>): ComponentRequest {
  switch (r.component) {
    case "KpiRow":
      return { component: "KpiRow", title: r.title, period: r.period, condition: r.condition };
    case "TrendChart":
      return { component: "TrendChart", title: r.title, period: r.period, condition: r.condition, compare_to_prior: r.compare_to_prior ?? true };
    case "RankedBars":
      return { component: "RankedBars", title: r.title, period: r.period, condition: r.condition, metric: r.metric ?? "revenue", limit: r.limit ?? 5 };
  }
}

/** Keep the narrative only if every number in it appears verbatim in a tool result. */
function checkNarrative(narrative: string | undefined, toolText: string, trace: TraceStep[]): string | undefined {
  if (!narrative) return undefined;
  const numbers = narrative.match(/\d[\d,.]*/g) ?? [];
  const unknown = numbers.map((n) => n.replace(/[,.]+$/, "")).filter((n) => !toolText.includes(n.replace(/,/g, "")));
  if (unknown.length) {
    trace.push({ tier: "agent", action: "narrative_dropped", detail: `numbers not found in tool results: ${unknown.join(", ")}` });
    return undefined;
  }
  return narrative;
}

export async function runAgent(question: string): Promise<BoardSpec> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is not set; ask_store needs Claude.");
  }
  const anthropic = new Anthropic();
  const trace: TraceStep[] = [{ tier: "experience", action: "route", detail: "ask_store → agent" }];

  const systemTools = await listSystemTools();
  const tools: Anthropic.Tool[] = [
    ...systemTools.map((t) => ({
      name: t.name,
      description: t.description ?? t.title ?? t.name,
      input_schema: t.inputSchema as Anthropic.Tool["input_schema"],
    })),
    COMPOSE_TOOL,
  ];
  const systemToolNames = new Set(systemTools.map((t) => t.name));

  const messages: Anthropic.MessageParam[] = [{ role: "user", content: question }];
  let toolText = "";

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const last = turn === MAX_TURNS;
    const started = Date.now();
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 2000,
      system: SYSTEM_PROMPT,
      tools,
      tool_choice: last ? { type: "tool", name: "compose_board" } : { type: "auto" },
      messages,
    });
    const uses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    trace.push({
      tier: "agent",
      action: `turn ${turn}`,
      detail: uses.length ? `calls ${uses.map((u) => u.name).join(", ")}` : "no tool call",
      ms: Date.now() - started,
    });
    messages.push({ role: "assistant", content: response.content });

    const compose = uses.find((u) => u.name === "compose_board");
    if (compose) {
      const parsed = ComposeSchema.safeParse(compose.input);
      if (!parsed.success) {
        messages.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: compose.id, is_error: true, content: `Invalid board: ${parsed.error.message}` }],
        });
        continue;
      }
      const narrative = checkNarrative(parsed.data.narrative, toolText, trace);
      return composeBoard({
        title: parsed.data.title,
        path: "agent",
        requests: parsed.data.components.map(toRequest),
        narrative,
        trace,
      });
    }

    if (!uses.length) {
      messages.push({ role: "user", content: "Use the system tools if you need data, then call compose_board." });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const use of uses) {
      if (!systemToolNames.has(use.name)) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: `Unknown tool ${use.name}` });
        continue;
      }
      try {
        const data = await callSystemTool<unknown>(use.name, (use.input ?? {}) as Record<string, unknown>, trace);
        const text = JSON.stringify(data);
        toolText += text;
        results.push({ type: "tool_result", tool_use_id: use.id, content: text });
      } catch (err) {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: err instanceof Error ? err.message : String(err) });
      }
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error("The agent did not compose a board within its turn budget.");
}
