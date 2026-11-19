// One Claude thread as Studio shows it, the same in the sidebar and full screen: each message,
// Claude's words, a checklist of tool calls labelled Fast tool or Claude, the files changed and
// who changed them, and Undo back to the checkpoint taken before the message.

import { state } from "@fast/core";

import { view } from "../shared";
import {
  activeThread,
  availability,
  type ClaudeAvailability,
  refreshClaude,
  type Thread,
  undoTurn,
} from "./state";

type Turn = Thread["turns"][number];
type Item = Turn["items"][number];
type ToolItem = Extract<Item, { type: "tool" }>;

const confirming = state<string | null>(null);
const undoError = state<string | null>(null);

const BY_LABEL: Record<string, string> = {
  fast: "Fast tool",
  claude: "Claude",
  "fast-edited": "Fast tool, then Claude",
};

function seconds(ms: number | null): string {
  if (ms === null) return "";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function ToolRow(item: ToolItem): Node {
  const mark = item.ok === null ? "…" : item.ok ? "✓" : "✕";
  const said = item.ok === null ? "running" : item.ok ? "done" : "failed";
  return (
    <li>
      <span>
        <span className="wb-mark" aria-hidden="true">
          {mark}
        </span>
        <span className="sr-only">{`${said}: `}</span>
        <span className="mono">{item.tool}</span>
        {item.detail === null ? "" : ` ${item.detail}`}
      </span>
      <span className="wb-by" data-by={item.ok === false ? "fail" : item.source}>
        {item.ok === false ? `${item.label}, failed` : item.label}
      </span>
    </li>
  ) as Node;
}

function itemsOf(items: Item[]): Node[] {
  const nodes: Node[] = [];
  let tools: ToolItem[] = [];
  const flush = (): void => {
    if (tools.length === 0) return;
    const rows = tools.map((tool) => ToolRow(tool));
    nodes.push(
      (
        <ol className="wb-box" aria-label="Tool calls">
          {rows}
        </ol>
      ) as Node,
    );
    tools = [];
  };
  for (const item of items) {
    if (item.type === "tool") {
      tools.push(item);
      continue;
    }
    flush();
    nodes.push((<p className="wb-say">{item.text}</p>) as Node);
  }
  flush();
  return nodes;
}

function UndoControl(thread: Thread, index: number): Node {
  const key = `${thread.id}:${index}`;
  const region = view(
    () => [Object.is(confirming.value, key), undoError.value] as const,
    ([open, error]) => {
      if (!open) {
        return (
          <div className="wb-row">
            <button type="button" className="wb-btn" onClick={() => (confirming.value = key)}>
              Undo
            </button>
          </div>
        ) as Node;
      }
      const confirm = async (): Promise<void> => {
        undoError.value = await undoTurn(thread.id, index);
        if (undoError.value === null) confirming.value = null;
      };
      return (
        <div className="wb-row" role="group" aria-label="Confirm undo">
          <span className="wb-note">Put the app back as it was before this message?</span>
          <button type="button" className="wb-btn wb-btn-danger" onClick={() => void confirm()}>
            Undo changes
          </button>
          <button type="button" className="wb-btn" onClick={() => (confirming.value = null)}>
            Cancel
          </button>
          {error === null ? "" : ((<p className="wb-error">{error}</p>) as Node)}
        </div>
      ) as Node;
    },
  );
  // A reactive region renders as a JSX child, not as an item of a returned array.
  return (<div>{region}</div>) as Node;
}

function TurnView(thread: Thread, turn: Turn, index: number, last: boolean): Node[] {
  const nodes: Node[] = [];
  if (turn.context !== null) {
    const label = turn.context.split("\n")[0] ?? "";
    nodes.push((<span className="wb-context">{label}</span>) as Node);
  }
  nodes.push((<div className="wb-user">{turn.prompt}</div>) as Node);
  nodes.push(...itemsOf(turn.items));
  if (turn.status === "running") {
    nodes.push(
      (
        <p className="wb-working">
          <span className="wb-spin" aria-hidden="true" />
          Claude is working
        </p>
      ) as Node,
    );
    return nodes;
  }
  if (turn.files.length > 0) {
    const rows = turn.files.map(
      (file) =>
        (
          <li>
            <span>
              <span className="mono">{file.path}</span>
              {` ${file.status}`}
            </span>
            <span className="wb-by" data-by={file.by}>
              {BY_LABEL[file.by] ?? file.by}
            </span>
          </li>
        ) as Node,
    );
    nodes.push(
      (
        <ol className="wb-box" aria-label="Changed files">
          <li>
            <span className="wb-box-title">{`Changed files · ${turn.files.length}`}</span>
          </li>
          {rows}
        </ol>
      ) as Node,
    );
  }
  for (const denied of turn.result?.denied ?? []) {
    const what = denied.detail === null ? denied.tool : `${denied.tool} ${denied.detail}`;
    nodes.push((<p className="wb-note">{`Not allowed in Studio: ${what}`}</p>) as Node);
  }
  if (turn.status === "error" && turn.error !== null) {
    nodes.push((<p className="wb-error">{turn.error}</p>) as Node);
  }
  if (turn.status === "stopped") nodes.push((<p className="wb-note">Stopped.</p>) as Node);
  if (turn.status === "done" && turn.result?.durationMs != null) {
    nodes.push(
      (<p className="wb-note">{`Finished in ${seconds(turn.result.durationMs)}.`}</p>) as Node,
    );
  }
  for (const note of turn.notes) nodes.push((<p className="wb-note">{note}</p>) as Node);
  if (last && turn.checkpoint !== null && turn.undone === null) {
    nodes.push(UndoControl(thread, index));
  }
  return nodes;
}

export function ClaudeEmpty({ found }: { found: ClaudeAvailability }): Node {
  const missing = found.state === "missing";
  return (
    <div className="wb-empty">
      <h2>{missing ? "Connect Claude Code" : "Sign in to Claude Code"}</h2>
      <p>
        Studio runs your own Claude Code with your own login. It never asks for or stores a key.
        Everything else in Studio works without it.
      </p>
      {missing
        ? ([
            (<p>Install it in a terminal:</p>) as Node,
            (<pre>npm install -g @anthropic-ai/claude-code</pre>) as Node,
            (<p>Then sign in once:</p>) as Node,
          ] as Node[])
        : ((<p>Sign in once in a terminal:</p>) as Node)}
      <pre>claude auth login</pre>
      <div className="wb-row">
        <button type="button" className="wb-btn" onClick={() => void refreshClaude(true)}>
          Check again
        </button>
      </div>
    </div>
  ) as Node;
}

function Intro(): Node {
  return (
    <div className="wb-empty">
      <h2>What should we build?</h2>
      <p>
        Claude uses Fast's tools for the standard parts (data, routes, auth) and writes the rest.
        Studio saves a git checkpoint before each message, so every change can be undone.
      </p>
    </div>
  ) as Node;
}

/** The open thread, rebuilt as it streams and kept scrolled to the end. */
export function ThreadView(): Node {
  const box = (
    <div className="wb-thread" tabIndex={0} aria-label="Conversation with Claude">
      {view(
        () => [availability.value, activeThread.value] as const,
        ([found, shown]) => {
          if (found !== null && found.state !== "ready") return ClaudeEmpty({ found });
          // Read only here; the signal's deep-readonly type is the same data.
          const thread = shown as Thread | null;
          if (thread === null || thread.turns.length === 0) return Intro();
          const nodes = thread.turns.flatMap((turn, index) =>
            TurnView(thread, turn, index, index === thread.turns.length - 1),
          );
          requestAnimationFrame(() => {
            box.scrollTop = box.scrollHeight;
          });
          return nodes;
        },
      )}
    </div>
  ) as HTMLElement;
  return box;
}
