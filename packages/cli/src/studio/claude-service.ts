// PRD-154 step 2: Studio's Claude threads end to end. A turn checkpoints the app, runs the
// user's `claude` headless with Fast's MCP server, streams each event into the thread and out
// to every open Studio tab, then lists the files it changed and who changed them. One turn
// runs at a time, so each checkpoint holds exactly the work before it.

import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  changedSince,
  type CheckpointEntry,
  createCheckpoint,
  type GitInfo,
  gitInfo,
  initRepo,
  labelChanges,
  listCheckpoints,
  restoreCheckpoint,
} from "./checkpoint";
import {
  type ClaudeAvailability,
  detectClaude,
  findClaude,
  runClaudeTurn,
  type RunningTurn,
} from "./claude-bridge";
import type { BridgeEvent } from "./claude-stream";
import {
  createThreadStore,
  type Thread,
  type ThreadSummary,
  titleFrom,
  type Turn,
} from "./threads";

export interface ClaudeServiceOptions {
  root: string;
  /** Absolute path of the session's mcp.json, in Studio's state folder. */
  mcpConfig: string;
  broadcast(message: Record<string, unknown>): void;
  /** Where `claude` is; PATH by default. */
  findBin?: () => string | null;
  /** A turn is stopped after this long: FAST_STUDIO_TURN_TIMEOUT_MS, or 15 minutes. */
  turnTimeoutMs?: number;
}

export interface SendInput {
  threadId: string | null;
  prompt: string;
  /** Prepared context from a button ("Explain this trace"), sent ahead of the prompt. */
  context: string | null;
}

/** What a build turn adds to an ordinary one (PRD-154 step 4). */
export interface TurnExtras {
  systemPrompt?: string;
  timeoutMs?: number;
  /** The new thread's title, instead of one made from the prompt. */
  title?: string;
  onEvent?(event: BridgeEvent): void;
  /** Once the turn has finished and its changed files are known. */
  onDone?(turn: Turn): void;
}

export type Answer<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

export interface ClaudeService {
  availability(refresh?: boolean): Promise<ClaudeAvailability>;
  listThreads(): ThreadSummary[];
  getThread(id: string): Thread | null;
  send(input: SendInput, extras?: TurnExtras): Promise<Answer<{ threadId: string }>>;
  /** Stops the running turn; false when none runs. */
  stop(): boolean;
  running(): { threadId: string } | null;
  undo(threadId: string, turn: number): Promise<Answer<{ files: string[] }>>;
  git(): Promise<GitInfo>;
  initGit(): Promise<Answer<{ sha: string }>>;
  history(): Promise<CheckpointEntry[]>;
  shutdown(): Promise<void>;
  /** Synchronous, for exit handlers: signals the running turn's process. */
  stopNow(): void;
}

const PROMPT_MAX = 50_000;
const CONTEXT_MAX = 50_000;
const AVAILABILITY_TTL_MS = 30_000;
const ITEM_TEXT_MAX = 20_000;
const DEFAULT_TURN_TIMEOUT_MS = 15 * 60_000;
const PUBLISH_EVERY_MS = 150;
const ITEMS_MAX = 500;
const ITEMS_NOTE = `This turn showed its first ${ITEMS_MAX} steps; later ones are not kept.`;

function timeoutFromEnv(): number {
  const value = Number(process.env.FAST_STUDIO_TURN_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TURN_TIMEOUT_MS;
}

export function createClaudeService(options: ClaudeServiceOptions): ClaudeService {
  const { root } = options;
  const store = createThreadStore(root);
  const findBin = options.findBin ?? ((): string | null => findClaude());
  const timeoutMs = options.turnTimeoutMs ?? timeoutFromEnv();
  let cached: { at: number; value: ClaudeAvailability } | null = null;
  let current: { threadId: string; thread: Thread; turn: Turn; run: RunningTurn } | null = null;

  async function availability(refresh = false): Promise<ClaudeAvailability> {
    if (!refresh && cached !== null && Date.now() - cached.at < AVAILABILITY_TTL_MS) {
      return cached.value;
    }
    const value = await detectClaude(findBin());
    cached = { at: Date.now(), value };
    options.broadcast({ type: "claude", availability: value });
    return value;
  }

  // A turn's events arrive in bursts; the thread file and every tab are updated at most this
  // often, and always at once when a turn starts and ends.
  let pending: { thread: Thread; timer: ReturnType<typeof setTimeout> } | null = null;

  function flush(thread: Thread): void {
    store.save(thread);
    options.broadcast({ type: "thread", thread, running: current?.threadId ?? null });
  }

  function publish(thread: Thread, now = false): void {
    if (now) {
      if (pending !== null) clearTimeout(pending.timer);
      pending = null;
      flush(thread);
      return;
    }
    if (pending !== null) return;
    pending = {
      thread,
      timer: setTimeout(() => {
        pending = null;
        flush(thread);
      }, PUBLISH_EVERY_MS),
    };
  }

  function apply(thread: Thread, turn: Turn, event: BridgeEvent): void {
    if (event.type === "init") {
      thread.started = true;
    } else if (event.type === "text" || event.type === "tool") {
      if (turn.items.length >= ITEMS_MAX) {
        if (!turn.notes.includes(ITEMS_NOTE)) turn.notes.push(ITEMS_NOTE);
        return;
      }
      if (event.type === "text") {
        turn.items.push({ type: "text", text: event.text.slice(0, ITEM_TEXT_MAX) });
        return;
      }
      const { type: _type, ...call } = event;
      turn.items.push({ type: "tool", ...call, ok: null, summary: "", files: [] });
    } else if (event.type === "tool-result") {
      const item = turn.items.find(
        (entry) => entry.type === "tool" && Object.is(entry.id, event.id),
      );
      if (item?.type === "tool") {
        item.ok = event.ok;
        item.summary = event.summary;
        item.files = event.files;
      }
    } else {
      const { type: _type, subtype: _subtype, ...result } = event;
      turn.result = result;
    }
  }

  async function finish(
    thread: Thread,
    turn: Turn,
    startedAt: number,
    outcome: {
      stopped: boolean;
      timedOut: boolean;
      exitCode: number | null;
      stderr: string;
    },
    limitMs: number,
  ): Promise<void> {
    // The files first: the turn reads as finished only once everything about it is known.
    if (turn.checkpoint !== null) {
      try {
        turn.files = labelChanges(root, await changedSince(root, turn.checkpoint.sha), startedAt);
      } catch (error) {
        turn.notes.push(`Could not list the changed files: ${messageOf(error)}`);
      }
    }
    // A call still open when the process ended never finished.
    for (const item of turn.items) if (item.type === "tool" && item.ok === null) item.ok = false;
    if (outcome.stopped) {
      turn.status = "stopped";
      if (outcome.timedOut) {
        const limit =
          limitMs >= 60_000
            ? `${Math.round(limitMs / 60_000)} min`
            : `${Math.round(limitMs / 1000)} s`;
        turn.notes.push(`The turn timed out after ${limit} and was stopped.`);
      }
    } else if (turn.result?.ok === true) {
      turn.status = "done";
    } else {
      turn.status = "error";
      turn.error =
        (turn.result?.text ?? "") ||
        outcome.stderr ||
        `claude exited with code ${outcome.exitCode ?? "unknown"} and no result`;
    }
  }

  async function send(
    input: SendInput,
    extras: TurnExtras = {},
  ): Promise<Answer<{ threadId: string }>> {
    const prompt = input.prompt.trim();
    if (prompt === "") return { ok: false, status: 400, error: "Say what to build or change." };
    if (prompt.length > PROMPT_MAX || (input.context?.length ?? 0) > CONTEXT_MAX) {
      return { ok: false, status: 413, error: "The prompt is too long." };
    }
    if (current !== null) {
      return { ok: false, status: 409, error: "Claude is still working on the last message." };
    }
    if (!existsSync(join(root, "package.json")) || !existsSync(options.mcpConfig)) {
      return { ok: false, status: 409, error: "There is no app here yet (no package.json)." };
    }
    const found = await availability(cached?.value.state !== "ready");
    const bin = findBin();
    if (found.state !== "ready" || bin === null) {
      return { ok: false, status: 409, error: `Claude Code is ${found.state}.` };
    }
    // Checked again: the availability probe awaited.
    if (current !== null) {
      return { ok: false, status: 409, error: "Claude is still working on the last message." };
    }
    let thread: Thread;
    if (input.threadId === null) {
      thread = store.create(extras.title ?? titleFrom(prompt));
    } else {
      const found = store.get(input.threadId);
      if (found === null) return { ok: false, status: 404, error: "No such thread." };
      thread = found;
    }

    const startedAt = Date.now();
    const turn: Turn = {
      prompt,
      context: input.context,
      at: new Date(startedAt).toISOString(),
      status: "running",
      items: [],
      checkpoint: null,
      files: [],
      result: null,
      error: null,
      notes: [],
      undone: null,
    };
    try {
      turn.checkpoint = await createCheckpoint(root, thread.title);
      if (turn.checkpoint === null) {
        turn.notes.push(
          "The app is not a git repository, so this turn has no checkpoint and cannot be undone.",
        );
      }
    } catch (error) {
      turn.notes.push(`No checkpoint, so this turn cannot be undone: ${messageOf(error)}`);
    }
    thread.turns.push(turn);

    const run = runClaudeTurn({
      bin,
      root,
      mcpConfig: options.mcpConfig,
      sessionId: thread.sessionId,
      resume: thread.started,
      prompt: input.context === null ? prompt : `${input.context}\n\n${prompt}`,
      timeoutMs: extras.timeoutMs ?? timeoutMs,
      systemPrompt: extras.systemPrompt,
      onEvent: (event) => {
        apply(thread, turn, event);
        publish(thread);
        extras.onEvent?.(event);
      },
    });
    current = { threadId: thread.id, thread, turn, run };
    publish(thread, true);
    void run.done.then(async (outcome) => {
      // No throttled write of a half-finished turn may land after this.
      if (pending !== null) clearTimeout(pending.timer);
      pending = null;
      await finish(thread, turn, startedAt, outcome, extras.timeoutMs ?? timeoutMs);
      current = null;
      publish(thread, true);
      extras.onDone?.(turn);
    });
    return { ok: true, threadId: thread.id };
  }

  async function undo(threadId: string, index: number): Promise<Answer<{ files: string[] }>> {
    if (current !== null) return { ok: false, status: 409, error: "Wait for Claude to finish." };
    const thread = store.get(threadId);
    const turn = thread?.turns[index];
    if (thread === null || turn === undefined) {
      return { ok: false, status: 404, error: "No such turn." };
    }
    if (turn.checkpoint === null)
      return { ok: false, status: 409, error: "This turn has no checkpoint." };
    if (turn.undone !== null)
      return { ok: false, status: 409, error: "This turn is already undone." };
    try {
      const result = await restoreCheckpoint(root, turn.checkpoint.sha);
      turn.undone = new Date().toISOString();
      if (result.saved !== null) {
        turn.notes.push(
          `Undone. What was undone is saved as checkpoint ${result.saved.slice(0, 7)}.`,
        );
      }
      publish(thread, true);
      return { ok: true, files: result.files.map((file) => file.path) };
    } catch (error) {
      return { ok: false, status: 500, error: messageOf(error) };
    }
  }

  return {
    availability,
    listThreads: () => store.list(),
    getThread: (id) => store.get(id),
    send,
    stop(): boolean {
      if (current === null) return false;
      current.run.stop();
      return true;
    },
    running: () => (current === null ? null : { threadId: current.threadId }),
    undo,
    git: () => gitInfo(root),
    async initGit(): Promise<Answer<{ sha: string }>> {
      try {
        const sha = await initRepo(root);
        options.broadcast({ type: "git", git: await gitInfo(root) });
        return { ok: true, sha };
      } catch (error) {
        return { ok: false, status: 409, error: messageOf(error) };
      }
    },
    history: () => listCheckpoints(root),
    stopNow(): void {
      current?.run.kill();
    },
    async shutdown(): Promise<void> {
      if (current === null) return;
      const { run } = current;
      run.stop();
      await Promise.race([run.done, Bun.sleep(4_000)]);
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
