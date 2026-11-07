import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMcpHandler, MCP_PROTOCOL_VERSION, type McpTool } from "../src/studio/mcp";
import { STUDIO_TOOL_NAMES } from "../src/studio/mcp-tools";
import { CLI, writeApp } from "./helpers/app-server";
import { type RunningStudio, startStudio } from "./helpers/studio";

const dirs: string[] = [];
let running: RunningStudio | null = null;
afterEach(async () => {
  await running?.stop();
  running = null;
});
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const echo: McpTool = {
  name: "echo",
  description: "Returns its input.",
  inputSchema: {
    type: "object",
    properties: { word: { type: "string", pattern: "^[a-z]+$" } },
    required: ["word"],
    additionalProperties: false,
  },
  run: async (input) => ({ said: input.word }),
};

const handle = createMcpHandler({ tools: [echo], version: "9.9.9" });

// ---------------------------------------------------------------------------
// JSON-RPC surface
// ---------------------------------------------------------------------------

describe("createMcpHandler(): protocol", () => {
  it("initialize: answers with the protocol version, tools capability and server info", async () => {
    const reply = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "t" },
      },
    });
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "fast", version: "9.9.9" },
        instructions: expect.any(String),
      },
    });
  });

  it("initialize: an older version the server knows is echoed back, an unknown one gets the latest", async () => {
    const old = (await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    })) as { result: { protocolVersion: string } };
    expect(old.result.protocolVersion).toBe("2025-03-26");
    const future = (await handle({
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: { protocolVersion: "2099-01-01" },
    })) as { result: { protocolVersion: string } };
    expect(future.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
  });

  it("a notification gets no reply; ping gets an empty result", async () => {
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await handle({ jsonrpc: "2.0", id: "p", method: "ping" })).toEqual({
      jsonrpc: "2.0",
      id: "p",
      result: {},
    });
  });

  it("tools/list: each tool's name, description and input schema", async () => {
    const reply = (await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as {
      result: { tools: unknown[] };
    };
    expect(reply.result.tools).toEqual([
      { name: "echo", description: "Returns its input.", inputSchema: echo.inputSchema },
    ]);
  });

  it("tools/call: the result as JSON text and as structured content", async () => {
    const reply = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "echo", arguments: { word: "hi" } },
    });
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: {
        content: [{ type: "text", text: JSON.stringify({ said: "hi" }, null, 2) }],
        structuredContent: { said: "hi" },
        isError: false,
      },
    });
  });

  it("tools/call: invalid arguments come back as a tool error naming the field", async () => {
    for (const args of [{}, { word: "Hi!" }, { word: "ok", extra: 1 }, { word: 3 }]) {
      const reply = (await handle({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "echo", arguments: args },
      })) as { result: { isError: boolean; content: { text: string }[] } };
      expect(reply.result.isError).toBe(true);
      expect(reply.result.content[0]?.text).toMatch(/word|extra/);
    }
  });

  it("errors: unknown method -32601, unknown tool -32602, malformed request -32600", async () => {
    expect(await handle({ jsonrpc: "2.0", id: 5, method: "nope" })).toMatchObject({
      error: { code: -32601 },
    });
    expect(
      await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } }),
    ).toMatchObject({ error: { code: -32602 } });
    expect(await handle({ id: 7 })).toMatchObject({ id: 7, error: { code: -32600 } });
  });

  it("a batch is answered as an array without the notifications", async () => {
    const reply = await handle([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]);
    expect(reply).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });
});

// ---------------------------------------------------------------------------
// Transports
// ---------------------------------------------------------------------------

const EXPECTED_TOOLS = [
  "list_routes",
  "read_schema",
  "read_config",
  "last_error",
  "recent_requests",
  "trace",
  "project_status",
  "create_entity",
  "add_route",
  "add_auth",
  "add_socket",
  "add_flow",
  "add_seo",
  "add_deploy",
];

describe("fast studio: MCP over Streamable HTTP", () => {
  it("POST /mcp with the token: initialize and tools/list", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-mcp-")));
    dirs.push(dir);
    const studio = await startStudio(dir);
    running = studio;
    const post = (body: unknown): Promise<Response> =>
      studio.get("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      });
    const init = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {} },
    });
    expect(init.status).toBe(200);
    expect(init.headers.get("content-type")).toContain("application/json");
    expect(
      ((await init.json()) as { result: { serverInfo: { name: string } } }).result.serverInfo.name,
    ).toBe("fast");
    const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    const list = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(EXPECTED_TOOLS);
    expect<string[]>([...STUDIO_TOOL_NAMES]).toEqual(EXPECTED_TOOLS);
  });

  it("GET /mcp is 405: the server opens no stream of its own", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-mcp-")));
    dirs.push(dir);
    running = await startStudio(dir);
    expect((await running.get("/mcp")).status).toBe(405);
  });
});

describe("fast studio mcp: stdio", () => {
  it("answers newline-delimited JSON-RPC on stdin and stdout, with no Studio running", async () => {
    const dir = writeApp("studio-stdio", {
      "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n",
    });
    dirs.push(dir);
    const proc = Bun.spawn(["bun", CLI, "studio", "mcp", dir], {
      env: { ...process.env, FAST_NO_OPEN: "1" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const messages = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: MCP_PROTOCOL_VERSION },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_routes", arguments: {} },
      },
    ];
    for (const message of messages) proc.stdin.write(`${JSON.stringify(message)}\n`);
    proc.stdin.end();
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    const replies = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { id: number; result: Record<string, unknown> });
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3]);
    const tools = (replies[1]?.result.tools as { name: string }[]).map((tool) => tool.name);
    expect(tools).toEqual(EXPECTED_TOOLS);
    const routes = replies[2]?.result.structuredContent as { routes: { path: string }[] };
    expect(routes.routes.map((route) => route.path)).toEqual(["/"]);
  });
});
