// PRD-154 FR7: the Model Context Protocol surface Claude Code talks to. Only what a tools-only
// server needs: initialize, ping, tools/list and tools/call over JSON-RPC 2.0, shared by the
// Streamable HTTP transport (POST /mcp) and stdio (`fast studio mcp`). Implemented here rather
// than through the MCP SDK so @fast/cli keeps one dependency.

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const KNOWN_VERSIONS = new Set([MCP_PROTOCOL_VERSION, "2025-03-26", "2024-11-05"]);

export interface JsonSchema {
  type?: "object" | "string" | "integer" | "number" | "boolean" | "array";
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly (string | number)[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  run(input: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/** Thrown by a tool for a refusal the caller should read: reported as a tool error, not a crash. */
export interface ToolRefusal extends Error {
  readonly refusal: true;
}

export function refuse(message: string): ToolRefusal {
  return Object.assign(new Error(message), { refusal: true as const });
}

function isRefusal(error: unknown): error is ToolRefusal {
  return error instanceof Error && (error as Partial<ToolRefusal>).refusal === true;
}

/** Every problem with `value` against `schema`, each naming the field. Empty when valid. */
export function validateInput(schema: JsonSchema, value: unknown, at = "input"): string[] {
  const problems: string[] = [];
  if (schema.enum !== undefined) {
    if (!schema.enum.some((allowed) => Object.is(allowed, value))) {
      problems.push(`${at} must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`);
    }
    return problems;
  }
  switch (schema.type) {
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return [`${at} must be an object`];
      }
      const record = value as Record<string, unknown>;
      for (const key of schema.required ?? []) {
        if (record[key] === undefined) problems.push(`${at}.${key} is required`);
      }
      for (const [key, item] of Object.entries(record)) {
        const property = schema.properties?.[key];
        if (property === undefined) {
          if (schema.additionalProperties === false) problems.push(`${at}.${key} is not allowed`);
          continue;
        }
        problems.push(...validateInput(property, item, `${at}.${key}`));
      }
      return problems;
    }
    case "array": {
      if (!Array.isArray(value)) return [`${at} must be an array`];
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        problems.push(`${at} needs at least ${schema.minItems} items`);
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        problems.push(`${at} takes at most ${schema.maxItems} items`);
      }
      if (schema.items !== undefined) {
        const items = schema.items;
        value.forEach((item, index) =>
          problems.push(...validateInput(items, item, `${at}[${index}]`)),
        );
      }
      return problems;
    }
    case "string": {
      if (typeof value !== "string") return [`${at} must be a string`];
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        problems.push(`${at} is longer than ${schema.maxLength} characters`);
      }
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
        problems.push(`${at} must match ${schema.pattern}`);
      }
      return problems;
    }
    case "integer":
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return [`${at} must be a number`];
      if (schema.type === "integer" && !Number.isInteger(value))
        return [`${at} must be an integer`];
      if (schema.minimum !== undefined && value < schema.minimum) {
        problems.push(`${at} must be at least ${schema.minimum}`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        problems.push(`${at} must be at most ${schema.maximum}`);
      }
      return problems;
    }
    case "boolean":
      return typeof value === "boolean" ? [] : [`${at} must be true or false`];
    default:
      return [];
  }
}

type Id = string | number | null;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}

function reply(id: Id, result: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

function failure(id: Id, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function isRequest(message: unknown): message is JsonRpcRequest {
  if (message === null || typeof message !== "object") return false;
  const m = message as Record<string, unknown>;
  return Object.is(m.jsonrpc, "2.0") && typeof m.method === "string";
}

function idOf(message: unknown): Id {
  const id = (message as { id?: unknown } | null)?.id;
  return typeof id === "string" || typeof id === "number" ? id : null;
}

function textResult(value: Record<string, unknown>, isError: boolean): Record<string, unknown> {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
    isError,
  };
}

function errorResult(message: string): Record<string, unknown> {
  return { content: [{ type: "text", text: message }], isError: true };
}

const INSTRUCTIONS =
  "Fast's own tools for the app this Studio serves. Read tools describe the live app (routes, " +
  "schema, config, the last dev server error, request traces). Build tools write plain Fast " +
  "code with the generators create-fast uses and return the files they wrote; they never " +
  "overwrite a file unless called with overwrite: true. Write the app's own logic yourself.";

export type McpHandler = (message: unknown) => Promise<unknown>;

/**
 * One JSON-RPC message (or a batch) in, its reply out: null for a notification, which the
 * protocol answers with nothing.
 */
export function createMcpHandler(o: { tools: McpTool[]; version: string }): McpHandler {
  const byName = new Map(o.tools.map((tool) => [tool.name, tool]));

  async function one(message: unknown): Promise<Record<string, unknown> | null> {
    if (!isRequest(message)) return failure(idOf(message), -32600, "Invalid JSON-RPC request");
    const isNotification = !("id" in message);
    const id = message.id ?? null;
    if (isNotification) return null;
    switch (message.method) {
      case "initialize": {
        const asked = message.params?.protocolVersion;
        const version =
          typeof asked === "string" && KNOWN_VERSIONS.has(asked) ? asked : MCP_PROTOCOL_VERSION;
        return reply(id, {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "fast", version: o.version },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, {
          tools: o.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
          })),
        });
      case "tools/call": {
        const name = message.params?.name;
        const tool = typeof name === "string" ? byName.get(name) : undefined;
        if (tool === undefined) return failure(id, -32602, `Unknown tool: ${String(name)}`);
        const input = message.params?.arguments ?? {};
        const problems = validateInput(tool.inputSchema, input);
        if (problems.length > 0) return reply(id, errorResult(problems.join("; ")));
        try {
          return reply(id, textResult(await tool.run(input as Record<string, unknown>), false));
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          return reply(id, errorResult(isRefusal(error) ? text : `${tool.name} failed: ${text}`));
        }
      }
      default:
        return failure(id, -32601, `Method not found: ${message.method}`);
    }
  }

  return async (message: unknown): Promise<unknown> => {
    if (!Array.isArray(message)) return one(message);
    const replies = await Promise.all(message.map(one));
    const answered = replies.filter((entry) => entry !== null);
    return answered.length === 0 ? null : answered;
  };
}

/** Parses one line or body; a parse error is answered as the protocol says (-32700). */
export async function handleRaw(handle: McpHandler, raw: string): Promise<unknown> {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return failure(null, -32700, "Parse error");
  }
  return handle(message);
}
