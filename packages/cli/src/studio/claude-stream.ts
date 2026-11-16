// PRD-154 step 2: what a headless `claude -p --output-format stream-json --verbose` prints,
// one JSON object per line, turned into the few events Studio's thread shows. Hooks, rate
// limits, thinking and anything unknown are dropped, so a newer Claude Code that adds event
// types still streams.

import { isAbsolute, relative, sep } from "node:path";

export type ToolSource = "fast" | "claude";

export type BridgeEvent =
  | { type: "init"; sessionId: string; model: string | null; fastConnected: boolean | null }
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      /** The tool's own name: `create_entity` for a Fast tool, `Edit` or `Bash` for Claude's. */
      tool: string;
      source: ToolSource;
      label: "Fast tool" | "Claude";
      /** The app-relative file the call reads or writes, when it names one. */
      file: string | null;
      /** One line saying what the call is about: a file, a command, a route, an entity. */
      detail: string | null;
    }
  | { type: "tool-result"; id: string; ok: boolean; summary: string; files: string[] }
  | {
      type: "result";
      ok: boolean;
      subtype: string;
      text: string;
      durationMs: number | null;
      costUsd: number | null;
      denied: { tool: string; detail: string | null }[];
    };

export interface ParseOptions {
  /** The app folder, so absolute file paths are shown relative to it. */
  root: string;
  /** Applied to every string of a line before Studio reads or caps any of it. */
  redact?: (text: string) => string;
}

function redactDeep(node: unknown, redact: (text: string) => string): unknown {
  if (typeof node === "string") return redact(node);
  if (Array.isArray(node)) return node.map((item) => redactDeep(item, redact));
  if (!isObject(node)) return node;
  const out: Json = {};
  for (const [key, value] of Object.entries(node)) out[key] = redactDeep(value, redact);
  return out;
}

const FAST_PREFIX = "mcp__fast__";
const SUMMARY_MAX = 300;
/** The most of Claude's text, or a result, one event keeps. */
export const TEXT_MAX = 20_000;
/** The most of a tool call's detail (a command, a path) one event keeps. */
export const DETAIL_MAX = 500;
/** A stream line past this is dropped: no event Studio shows needs one. */
export const LINE_MAX = 1024 * 1024;

function cap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function appRelative(path: string, root: string): string {
  if (!isAbsolute(path)) return path;
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return path;
  return rel.split(sep).join("/");
}

function fileOf(input: Json, root: string): string | null {
  const path = str(input.file_path) ?? str(input.notebook_path) ?? null;
  return path === null ? null : appRelative(path, root);
}

/** What a call is about, by the inputs Claude Code's and Fast's tools take. */
function detailOf(tool: string, input: Json, file: string | null): string | null {
  if (file !== null) return file;
  const command = str(input.command);
  if (command !== null) return command.split("\n")[0] ?? command;
  const pattern = str(input.pattern);
  if (pattern !== null) return pattern;
  const fastKeys = ["name", "path", "kind", "id"];
  for (const key of fastKeys) {
    const value = str(input[key]);
    if (value !== null) return value;
  }
  return tool.startsWith("mcp__") ? null : (str(input.description) ?? null);
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (isObject(part) && part.type === "text" ? (str(part.text) ?? "") : ""))
    .join("\n");
}

function summarize(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > SUMMARY_MAX ? `${trimmed.slice(0, SUMMARY_MAX)}…` : trimmed;
}

/** A Fast build tool answers `{ files: [{ path, action }] }`; anything else lists none. */
function filesOf(text: string): string[] {
  if (!text.trimStart().startsWith("{")) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isObject(parsed) || !Array.isArray(parsed.files)) return [];
    return parsed.files.flatMap((file) =>
      isObject(file) && str(file.path) !== null ? [String(file.path)] : [],
    );
  } catch {
    return [];
  }
}

function toolEvent(block: Json, root: string): BridgeEvent | null {
  const id = str(block.id);
  const name = str(block.name);
  if (id === null || name === null) return null;
  const input = isObject(block.input) ? block.input : {};
  const fast = name.startsWith(FAST_PREFIX);
  const tool = fast ? name.slice(FAST_PREFIX.length) : name;
  const file = fileOf(input, root);
  return {
    type: "tool",
    id,
    tool,
    source: fast ? "fast" : "claude",
    label: fast ? "Fast tool" : "Claude",
    file,
    detail: (() => {
      const detail = detailOf(name, input, file);
      return detail === null ? null : cap(detail, DETAIL_MAX);
    })(),
  };
}

function assistantEvents(line: Json, root: string): BridgeEvent[] {
  const message = isObject(line.message) ? line.message : {};
  // A subagent's own messages belong to its parent call; Studio shows the top level only.
  if (str(line.parent_tool_use_id) !== null) return [];
  const content = Array.isArray(message.content) ? message.content : [];
  const events: BridgeEvent[] = [];
  for (const block of content) {
    if (!isObject(block)) continue;
    if (block.type === "text") {
      const text = str(block.text) ?? "";
      if (text.trim() !== "") events.push({ type: "text", text: cap(text, TEXT_MAX) });
    } else if (block.type === "tool_use") {
      const event = toolEvent(block, root);
      if (event !== null) events.push(event);
    }
  }
  return events;
}

function userEvents(line: Json): BridgeEvent[] {
  if (str(line.parent_tool_use_id) !== null) return [];
  const message = isObject(line.message) ? line.message : {};
  const content = Array.isArray(message.content) ? message.content : [];
  const events: BridgeEvent[] = [];
  for (const block of content) {
    if (!isObject(block) || block.type !== "tool_result") continue;
    const id = str(block.tool_use_id);
    if (id === null) continue;
    const text = textOf(block.content);
    events.push({
      type: "tool-result",
      id,
      ok: block.is_error !== true,
      summary: summarize(text),
      files: filesOf(text),
    });
  }
  return events;
}

function deniedOf(value: unknown): { tool: string; detail: string | null }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((denial) => {
    if (!isObject(denial)) return [];
    const name = str(denial.tool_name) ?? "unknown";
    const input = isObject(denial.tool_input) ? denial.tool_input : {};
    const tool = name.startsWith(FAST_PREFIX) ? name.slice(FAST_PREFIX.length) : name;
    return [{ tool, detail: detailOf(name, input, str(input.file_path)) }];
  });
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The events one line of stream-json holds; none for a line Studio does not show. */
export function parseStreamLine(raw: string, options: ParseOptions): BridgeEvent[] {
  if (raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (options.redact !== undefined) parsed = redactDeep(parsed, options.redact);
  const line = parsed;
  if (!isObject(line)) return [];
  if (line.type === "system" && line.subtype === "init") {
    const sessionId = str(line.session_id);
    if (sessionId === null) return [];
    const servers = Array.isArray(line.mcp_servers) ? line.mcp_servers : [];
    const fast = servers.find((server) => isObject(server) && server.name === "fast");
    return [
      {
        type: "init",
        sessionId,
        model: str(line.model),
        fastConnected: isObject(fast) ? fast.status === "connected" : null,
      },
    ];
  }
  if (line.type === "assistant") return assistantEvents(line, options.root);
  if (line.type === "user") return userEvents(line);
  if (line.type === "result") {
    return [
      {
        type: "result",
        ok: line.is_error !== true && line.subtype === "success",
        subtype: str(line.subtype) ?? "unknown",
        text: cap(str(line.result) ?? "", TEXT_MAX),
        durationMs: num(line.duration_ms),
        costUsd: num(line.total_cost_usd),
        denied: deniedOf(line.permission_denials),
      },
    ];
  }
  return [];
}

export interface LineSplitter {
  push(chunk: string): void;
  /** Hands over a last line that had no newline. */
  end(): void;
}

export interface SplitterOptions {
  maxLine?: number;
  onDrop?: () => void;
}

export function createLineSplitter(
  onLine: (line: string) => void,
  options: SplitterOptions = {},
): LineSplitter {
  const max = options.maxLine ?? LINE_MAX;
  let buffered = "";
  // Inside a line already over the cap: everything up to its newline is thrown away.
  let skipping = false;
  function emit(line: string): void {
    if (skipping || line.length > max) {
      skipping = false;
      options.onDrop?.();
      return;
    }
    onLine(line);
  }
  return {
    push(chunk: string): void {
      buffered += chunk;
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        emit(buffered.slice(0, newline));
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
      }
      if (buffered.length > max) {
        skipping = true;
        buffered = "";
      }
    },
    end(): void {
      if (buffered !== "" || skipping) emit(buffered);
      buffered = "";
    },
  };
}
