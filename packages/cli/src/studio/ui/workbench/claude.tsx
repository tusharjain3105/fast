// Claude's three sizes over one thread (PRD-154 step 2): a dark floating bar over the running
// app, a sidebar beside it, and full screen with the thread list and a live preview.

import { compute, For } from "@fast/core";

import { view } from "../shared";
import {
  CloseIcon,
  CollapseIcon,
  ExpandIcon,
  PlusIcon,
  SendIcon,
  SidebarIcon,
  StopIcon,
} from "./icons";
import {
  activeThread,
  activeThreadId,
  appPath,
  availability,
  draft,
  openThread,
  pendingContext,
  running,
  sendError,
  sending,
  sendPrompt,
  setSize,
  stopTurn,
  threads,
  type ThreadSummary,
} from "./state";
import { ThreadView } from "./thread";

const ready = compute(() => availability.value?.state === "ready");

function onComposerKey(event: KeyboardEvent): void {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void sendPrompt();
  }
}

function onSubmit(event: Event): void {
  event.preventDefault();
  if (running.value) void stopTurn();
  else void sendPrompt();
}

function SendOrStop({ dark }: { dark: boolean }): Node {
  return (
    <button
      type="submit"
      className={compute(() => (running.value ? "wb-send stop" : "wb-send"))}
      aria-label={compute(() => (running.value ? "Stop Claude" : "Send"))}
      disabled={compute(() => !running.value && (!ready.value || sending.value))}
      data-dark={dark ? "true" : "false"}
    >
      {compute(() => (running.value ? StopIcon() : SendIcon()))}
    </button>
  ) as Node;
}

function ContextChip(): Node {
  return view(
    () => pendingContext.value,
    (context) =>
      context === null
        ? null
        : ((
            <button
              type="button"
              className="wb-chip"
              title="Remove this context"
              aria-label={`Context: ${context.label}. Remove`}
              onClick={() => (pendingContext.value = null)}
            >
              {context.label}
              <CloseIcon />
            </button>
          ) as Node),
  ) as unknown as Node;
}

function ErrorLine(): Node {
  return view(
    () => sendError.value,
    (error) =>
      error === null
        ? null
        : ((
            <p className="wb-error" role="alert">
              {error}
            </p>
          ) as Node),
  ) as unknown as Node;
}

/** The textarea composer of the sidebar and full screen. */
function Composer({ id }: { id: string }): Node {
  return (
    <form className="wb-composer" onSubmit={onSubmit} aria-label="Send a message">
      <ErrorLine />
      <div className="wb-composer-row">
        <ContextChip />
        <textarea
          id={id}
          aria-label="Message Claude"
          rows={2}
          placeholder="Reply, or describe the next thing to build..."
          bind:value={draft}
          disabled={compute(() => !ready.value)}
          onKeyDown={onComposerKey}
        />
        <SendOrStop dark={false} />
      </div>
    </form>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Bar
// ---------------------------------------------------------------------------
function Bubble(): Node {
  return view(
    () => [availability.value, activeThread.value] as const,
    ([found, thread]) => {
      if (found !== null && found.state !== "ready") {
        return (
          <div className="wb-bubble" role="status">
            <span>
              {found.state === "missing"
                ? "Claude Code is not installed."
                : "Claude Code is not signed in."}
            </span>
            <button type="button" onClick={() => setSize("side")}>
              How to connect
            </button>
          </div>
        ) as Node;
      }
      const turn = thread?.turns.at(-1);
      if (thread === null || turn === undefined) return null;
      const tools = turn.items.filter((item) => item.type === "tool").length;
      let text: string;
      if (turn.status === "running")
        text = `Working · ${tools} tool ${tools === 1 ? "call" : "calls"}`;
      else if (turn.status === "error")
        text = (turn.error ?? "Claude stopped with an error.").slice(0, 200);
      else if (turn.status === "stopped") text = "Stopped.";
      else {
        const said = turn.result?.text ?? "";
        const files = turn.files.length;
        text = `${said.slice(0, 200)}${said.length > 200 ? "…" : ""} ${files} ${files === 1 ? "file" : "files"} changed.`;
      }
      return (
        <div className="wb-bubble" role="status">
          {turn.status === "running"
            ? ((<span className="wb-spin" aria-hidden="true" />) as Node)
            : ""}
          <span>{text}</span>
          <button type="button" onClick={() => setSize("side")}>
            Open thread
          </button>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

// The bar floats over the area, so the area keeps this much room below its content: the bar's
// height (it grows with a status bubble) plus its 24px offset and a 16px gap.
const BAR_OFFSET_PX = 24 + 16;
let barObserver: ResizeObserver | null = null;

function reserveBarSpace(bar: HTMLElement): void {
  barObserver?.disconnect();
  barObserver = new ResizeObserver(() => {
    if (!bar.isConnected) return;
    const space = Math.ceil(bar.getBoundingClientRect().height) + BAR_OFFSET_PX;
    document.documentElement.style.setProperty("--wb-bar-space", `${space}px`);
  });
  barObserver.observe(bar);
}

export function ClaudeBar(): Node {
  const bar = (
    <div className="wb-bar">
      <Bubble />
      <form className="wb-ask" onSubmit={onSubmit} aria-label="Ask Claude">
        <ContextChip />
        <input
          id="ask-bar"
          aria-label="Ask Claude"
          autocomplete="off"
          placeholder="Point at anything, then say what to build or change..."
          bind:value={draft}
          disabled={compute(() => !ready.value)}
        />
        <button
          type="button"
          className="wb-icon-btn"
          aria-label="Expand to sidebar"
          onClick={() => setSize("side")}
        >
          <SidebarIcon />
        </button>
        <SendOrStop dark={true} />
      </form>
    </div>
  ) as HTMLElement;
  reserveBarSpace(bar);
  return bar;
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
const title = compute(() => activeThread.value?.title ?? "Claude");

export function ClaudeSide(): Node {
  return (
    <aside className="wb-side" aria-label="Claude">
      <div className="wb-side-head">
        <h2>{title}</h2>
        <div>
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="New thread"
            onClick={() => void openThread(null)}
          >
            <PlusIcon />
          </button>
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="Full screen"
            onClick={() => setSize("full")}
          >
            <ExpandIcon />
          </button>
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="Collapse to bar"
            onClick={() => setSize("bar")}
          >
            <CollapseIcon />
          </button>
        </div>
      </div>
      <ThreadView />
      <Composer id="ask-side" />
    </aside>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Full screen
// ---------------------------------------------------------------------------
export function ClaudeFull({ proof }: { proof: () => Node }): Node {
  return (
    <div className="wb-full">
      <nav className="wb-threads" aria-label="Threads">
        <button type="button" className="wb-btn wb-new" onClick={() => void openThread(null)}>
          <PlusIcon /> New thread
        </button>
        <For each={threads}>
          {(t: ThreadSummary) =>
            (
              <button
                type="button"
                key={t.id}
                className="wb-thread-link"
                aria-current={compute(() =>
                  Object.is(activeThreadId.value, t.id) ? "true" : "false",
                )}
                onClick={() => void openThread(t.id)}
              >
                {t.title}
              </button>
            ) as Node
          }
        </For>
        <span className="wb-threads-note">
          Each message is saved with a git checkpoint first, so it can be undone.
        </span>
      </nav>
      <main className="wb-conv" aria-label="Conversation">
        <ThreadView />
        <Composer id="ask-full" />
      </main>
      <aside className="wb-preview" aria-label="Live preview">
        <h2>Live app</h2>
        <button
          type="button"
          className="wb-preview-card"
          aria-label="Open the app"
          onClick={() => {
            location.hash = "#/app";
            setSize("bar");
          }}
        >
          <span className="wb-preview-shot" />
          <span className="mono" style="margin-top: 8px; font-size: 12px">
            {appPath}
          </span>
        </button>
        <h2>Touches</h2>
        {view(
          () => activeThread.value?.turns.at(-1)?.files ?? [],
          (files) =>
            (
              <span
                className="mono"
                style="font-size: 12px; color: var(--wb-ink-2); overflow-wrap: anywhere"
              >
                {files.length === 0 ? "Nothing yet" : files.map((f) => f.path).join(" · ")}
              </span>
            ) as Node,
        )}
        <h2>Proof</h2>
        {proof()}
      </aside>
    </div>
  ) as Node;
}
