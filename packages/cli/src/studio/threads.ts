// PRD-154 step 2: Studio's Claude threads, one JSON file each under .fast/studio/threads
// (gitignored with the rest of .fast). A thread keeps its Claude session id, so a later turn
// resumes the same conversation, and a summary of each turn: the prompt, Claude's text, each
// tool call, the files changed and the checkpoint to undo to.

import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { ToolSource } from "./claude-stream";
import { statePath } from "./state-dir";

/** The app's threads, in Studio's state folder outside the app. */
export function threadsDir(root: string): string {
  return statePath(root, "threads");
}

export type TurnStatus = "running" | "done" | "error" | "stopped";
export type FileStatus = "added" | "modified" | "deleted";
/** fast-edited: a Fast tool wrote it this turn, then it changed again. */
export type FileAuthor = "fast" | "claude" | "fast-edited";

export type TurnItem =
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      tool: string;
      source: ToolSource;
      label: "Fast tool" | "Claude";
      file: string | null;
      detail: string | null;
      /** null while the call runs. */
      ok: boolean | null;
      summary: string;
      files: string[];
    };

export interface ChangedFile {
  path: string;
  status: FileStatus;
  by: FileAuthor;
}

export interface Turn {
  prompt: string;
  /** What a context button attached, shown above the prompt ("Explaining GET /posts"). */
  context: string | null;
  at: string;
  status: TurnStatus;
  items: TurnItem[];
  checkpoint: { sha: string; created: boolean } | null;
  files: ChangedFile[];
  result: {
    ok: boolean;
    text: string;
    durationMs: number | null;
    costUsd: number | null;
    denied: { tool: string; detail: string | null }[];
  } | null;
  error: string | null;
  /** Studio's own remarks on the turn: no checkpoint, what an undo restored. */
  notes: string[];
  /** When the turn was undone. */
  undone: string | null;
}

export interface Thread {
  version: 1;
  id: string;
  title: string;
  sessionId: string;
  /** Whether Claude has created the session, so the next turn resumes it. */
  started: boolean;
  createdAt: string;
  updatedAt: string;
  turns: Turn[];
}

export interface ThreadSummary {
  id: string;
  title: string;
  updatedAt: string;
  turns: number;
}

export interface ThreadStore {
  list(): ThreadSummary[];
  get(id: string): Thread | null;
  create(title: string): Thread;
  /** `touch: false` keeps updatedAt as set. */
  save(thread: Thread, options?: { touch?: boolean }): void;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TITLE_MAX = 60;

export function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  if (line === "") return "New thread";
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function isThread(value: unknown): value is Thread {
  if (typeof value !== "object" || value === null) return false;
  const thread = value as Partial<Thread>;
  return (
    thread.version === 1 &&
    typeof thread.id === "string" &&
    UUID.test(thread.id) &&
    typeof thread.sessionId === "string" &&
    typeof thread.title === "string" &&
    Array.isArray(thread.turns)
  );
}

export function createThreadStore(root: string): ThreadStore {
  const dir = threadsDir(root);

  function read(id: string): Thread | null {
    if (!UUID.test(id)) return null;
    const file = join(dir, `${id}.json`);
    if (!existsSync(file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      return isThread(parsed) && Object.is(parsed.id, id) ? parsed : null;
    } catch {
      return null;
    }
  }

  function save(thread: Thread, options: { touch?: boolean } = {}): void {
    if (options.touch !== false) thread.updatedAt = new Date().toISOString();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    // A prompt can hold anything the user typed, so the file is the user's alone, and is
    // renamed into place so a reader never sees half of it.
    const file = join(dir, `${thread.id}.json`);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(thread, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }

  return {
    list(): ThreadSummary[] {
      if (!existsSync(dir)) return [];
      const threads: ThreadSummary[] = [];
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const thread = read(name.slice(0, -".json".length));
        if (thread === null) continue;
        threads.push({
          id: thread.id,
          title: thread.title,
          updatedAt: thread.updatedAt,
          turns: thread.turns.length,
        });
      }
      return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    get: read,
    create(title: string): Thread {
      const now = new Date().toISOString();
      const thread: Thread = {
        version: 1,
        id: randomUUID(),
        title,
        sessionId: randomUUID(),
        started: false,
        createdAt: now,
        updatedAt: now,
        turns: [],
      };
      save(thread, { touch: false });
      return thread;
    },
    save,
  };
}
