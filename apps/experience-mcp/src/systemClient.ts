/**
 * MCP client for the bottom tier (commerce-system-mcp). Both the pass-through
 * path and the agent call system tools only through this client.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { TraceStep } from "@watch-pulse/contracts";

const SYSTEM_MCP_URL = process.env.SYSTEM_MCP_URL ?? "http://127.0.0.1:4200/mcp";

let clientPromise: Promise<Client> | null = null;

async function connect(): Promise<Client> {
  const client = new Client({ name: "watch-experience-mcp", version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(SYSTEM_MCP_URL)));
  return client;
}

async function getClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = connect().catch((err) => {
      clientPromise = null;
      throw err;
    });
  }
  return clientPromise;
}

export async function listSystemTools(): Promise<Tool[]> {
  const client = await getClient();
  const { tools } = await client.listTools();
  return tools;
}

/**
 * Call a system tool and return its structured result. Records a trace step
 * so the board can show which bottom-tier calls produced its numbers.
 */
export async function callSystemTool<T>(name: string, args: Record<string, unknown>, trace?: TraceStep[]): Promise<T> {
  const started = Date.now();
  let result;
  try {
    const client = await getClient();
    result = await client.callTool({ name, arguments: args });
  } catch (err) {
    clientPromise = null; // reconnect next time
    throw err;
  }
  const ms = Date.now() - started;
  trace?.push({ tier: "system", action: name, detail: JSON.stringify(args), ms });
  if (result.isError) {
    const text = Array.isArray(result.content) ? result.content.map((c) => ("text" in c ? c.text : "")).join(" ") : "";
    throw new Error(`system tool ${name} failed: ${text}`);
  }
  return result.structuredContent as T;
}
