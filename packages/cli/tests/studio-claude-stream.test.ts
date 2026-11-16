import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type BridgeEvent,
  createLineSplitter,
  DETAIL_MAX,
  parseStreamLine,
  TEXT_MAX,
} from "../src/studio/claude-stream";

const FIXTURES = join(import.meta.dir, "fixtures", "claude-stream");
const ROOT = "/work/app";

function eventsOf(file: string): BridgeEvent[] {
  const lines = readFileSync(join(FIXTURES, file), "utf8").split("\n");
  return lines.flatMap((line) => parseStreamLine(line, { root: ROOT }));
}

// ---------------------------------------------------------------------------
// Task 3: the stream-json parser and event labels
// ---------------------------------------------------------------------------

describe("claude-stream: parseStreamLine", () => {
  it("reads the session id and whether Fast's MCP server connected from init", () => {
    const [init] = eventsOf("turn.jsonl");
    expect(init).toEqual({
      type: "init",
      sessionId: "6f1c2c1e-1111-4a4a-9b9b-000000000001",
      model: "claude-opus-5-5",
      fastConnected: true,
    });
  });

  it("skips hooks, rate limits, thinking and blank or broken lines", () => {
    const types = eventsOf("turn.jsonl").map((e) => e.type);
    expect(types).toEqual([
      "init",
      "text",
      "tool",
      "tool-result",
      "tool",
      "tool-result",
      "tool",
      "tool-result",
      "tool",
      "tool-result",
      "text",
      "result",
    ]);
    expect(parseStreamLine("", { root: ROOT })).toEqual([]);
    expect(parseStreamLine("{not json", { root: ROOT })).toEqual([]);
    expect(parseStreamLine("42", { root: ROOT })).toEqual([]);
  });

  it("labels mcp__fast__* calls as Fast tool with the short tool name", () => {
    const tool = eventsOf("turn.jsonl").find((e) => e.type === "tool");
    expect(tool).toMatchObject({
      type: "tool",
      id: "toolu_fast1",
      tool: "create_entity",
      source: "fast",
      label: "Fast tool",
      detail: "post",
    });
  });

  it("labels Edit, Write and Bash as Claude, with the file relative to the app", () => {
    const tools = eventsOf("turn.jsonl").filter((e) => e.type === "tool");
    expect(tools[1]).toMatchObject({
      tool: "Write",
      source: "claude",
      label: "Claude",
      file: "routes/posts/index.tsx",
      detail: "routes/posts/index.tsx",
    });
    expect(tools[2]).toMatchObject({ tool: "Bash", source: "claude", detail: "bun run types" });
  });

  it("a Fast tool's result lists the files it wrote", () => {
    const result = eventsOf("turn.jsonl").find((e) => e.type === "tool-result");
    expect(result).toMatchObject({
      id: "toolu_fast1",
      ok: true,
      files: ["db/index.ts", "db/migrations/0002_create_posts.sql", "server/posts.server.ts"],
    });
  });

  it("a refused tool call is a failed result", () => {
    const results = eventsOf("turn.jsonl").filter((e) => e.type === "tool-result");
    expect(results[3]).toMatchObject({ id: "toolu_bash2", ok: false });
    expect((results[3] as { summary: string }).summary).toContain("denied");
  });

  it("the result carries the outcome, timing, cost and what was denied", () => {
    const result = eventsOf("turn.jsonl").at(-1);
    expect(result).toEqual({
      type: "result",
      ok: true,
      subtype: "success",
      text: "Done. /posts lists posts; run bun run db:migrate to create the table.",
      durationMs: 4680,
      costUsd: 0.2385452,
      denied: [{ tool: "Bash", detail: "rm -rf node_modules" }],
    });
  });

  it("an error result is not ok and keeps Claude's message", () => {
    const events = eventsOf("error.jsonl");
    expect(events[0]).toMatchObject({ type: "init", fastConnected: false });
    expect(events[1]).toMatchObject({
      type: "result",
      ok: false,
      subtype: "error_during_execution",
      text: "Invalid API key · Please run /login",
    });
  });

  it("another MCP server's tool is labelled Claude, not Fast tool", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "t9", name: "mcp__other__thing", input: {} }],
      },
    });
    expect(parseStreamLine(line, { root: ROOT })).toEqual([
      {
        type: "tool",
        id: "t9",
        tool: "mcp__other__thing",
        source: "claude",
        label: "Claude",
        file: null,
        detail: null,
      },
    ]);
  });

  it("a file outside the app keeps its absolute path", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/etc/hosts" } }],
      },
    });
    expect(parseStreamLine(line, { root: ROOT })[0]).toMatchObject({ file: "/etc/hosts" });
  });
});

describe("claude-stream: limits", () => {
  it("caps what a line can make Studio keep: text, detail and the result", () => {
    const huge = "x".repeat(100_000);
    const [text] = parseStreamLine(
      JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: huge }] } }),
      { root: ROOT },
    );
    expect(text?.type === "text" && text.text.length <= TEXT_MAX + 1).toBe(true);
    const [tool] = parseStreamLine(
      JSON.stringify({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: huge } }],
        },
      }),
      { root: ROOT },
    );
    expect(tool?.type === "tool" && (tool.detail?.length ?? 0) <= DETAIL_MAX + 1).toBe(true);
    const [result] = parseStreamLine(
      JSON.stringify({ type: "result", subtype: "success", result: huge }),
      { root: ROOT },
    );
    expect(result?.type === "result" && result.text.length <= TEXT_MAX + 1).toBe(true);
  });

  it("redact: hides a value in text, a command, a tool result and the result, before any cap", () => {
    const secret = "dummy-secret-value-4242";
    const redact = (text: string): string => text.split(secret).join("[redacted]");
    const options = { root: ROOT, redact };
    const lines = [
      { type: "assistant", message: { content: [{ type: "text", text: `It is ${secret}.` }] } },
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "t", name: "Bash", input: { command: `echo ${secret}` } },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            // The value straddles the 300-character summary cap: a cut first would leak its start.
            { type: "tool_result", tool_use_id: "t", content: `${"x".repeat(290)}${secret}` },
          ],
        },
      },
      { type: "result", subtype: "success", result: `Done: ${secret}` },
    ];
    const events = lines.flatMap((line) => parseStreamLine(JSON.stringify(line), options));
    const shown = JSON.stringify(events);
    expect(shown).not.toContain(secret);
    expect(shown).not.toContain("dummy-secret");
    expect(events.map((event) => event.type)).toEqual(["text", "tool", "tool-result", "result"]);
    expect(shown.match(/\[redacted\]/g)?.length).toBe(4);
  });

  it("drops a line longer than the cap and keeps reading the next ones", () => {
    const lines: string[] = [];
    let dropped = 0;
    const split = createLineSplitter((line) => lines.push(line), {
      maxLine: 10,
      onDrop: () => (dropped += 1),
    });
    split.push("short\n0123456789");
    split.push("0123456789more\nnext\n");
    split.end();
    expect(lines).toEqual(["short", "next"]);
    expect(dropped).toBe(1);
  });
});

describe("claude-stream: createLineSplitter", () => {
  it("joins lines split across chunks and flushes the last one", () => {
    const lines: string[] = [];
    const split = createLineSplitter((line) => lines.push(line));
    split.push('{"a":');
    split.push('1}\n{"b"');
    split.push(":2}\n\n");
    split.push('{"c":3}');
    expect(lines).toEqual(['{"a":1}', '{"b":2}', ""]);
    split.end();
    expect(lines).toEqual(['{"a":1}', '{"b":2}', "", '{"c":3}']);
  });
});
