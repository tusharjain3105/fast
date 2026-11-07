import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createThreadStore, THREADS_DIR, titleFrom } from "../src/studio/threads";

const dirs: string[] = [];

function appDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "fast-studio-threads-"));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), "{}");
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: threads persist under .fast/studio/threads
// ---------------------------------------------------------------------------

describe("threads: createThreadStore", () => {
  it("creates a thread with its own Claude session id and saves it owner-only", () => {
    const root = appDir();
    const store = createThreadStore(root);
    const thread = store.create("Add a watchlist");
    expect(thread.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(thread.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(thread.sessionId).not.toBe(thread.id);
    expect(thread.started).toBe(false);
    const file = join(root, THREADS_DIR, `${thread.id}.json`);
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, THREADS_DIR)).mode & 0o777).toBe(0o700);
  });

  it("a saved thread reads back the same, from a new store", () => {
    const root = appDir();
    const thread = createThreadStore(root).create("First build");
    thread.started = true;
    thread.turns.push({
      prompt: "make a page",
      context: null,
      at: "2026-11-07T10:00:00.000Z",
      status: "done",
      items: [
        { type: "text", text: "Done." },
        {
          type: "tool",
          id: "t1",
          tool: "add_route",
          source: "fast",
          label: "Fast tool",
          file: null,
          detail: "/about",
          ok: true,
          summary: "",
          files: ["routes/about/index.tsx"],
        },
      ],
      checkpoint: { sha: "abc123", created: true },
      files: [{ path: "routes/about/index.tsx", status: "added", by: "fast" }],
      result: { ok: true, text: "Done.", durationMs: 10, costUsd: 0.01, denied: [] },
      error: null,
      notes: [],
      undone: null,
    });
    createThreadStore(root).save(thread);
    expect(createThreadStore(root).get(thread.id)).toEqual(thread);
  });

  it("lists threads newest first with a summary, skipping unreadable files", () => {
    const root = appDir();
    const store = createThreadStore(root);
    const older = store.create("Older");
    older.updatedAt = "2026-11-01T00:00:00.000Z";
    store.save(older, { touch: false });
    const newer = store.create("Newer");
    writeFileSync(join(root, THREADS_DIR, "not-a-thread.json"), "{broken");
    const list = store.list();
    expect(list.map((t) => t.title)).toEqual(["Newer", "Older"]);
    expect(list[0]).toEqual({
      id: newer.id,
      title: "Newer",
      updatedAt: newer.updatedAt,
      turns: 0,
    });
  });

  it("never reads a path that is not a thread id", () => {
    const root = appDir();
    const store = createThreadStore(root);
    expect(store.get("../../package")).toBeNull();
    expect(store.get("")).toBeNull();
    expect(store.get("6f1c2c1e-1111-4a4a-9b9b-000000000001")).toBeNull();
  });

  it("an empty app has no threads and creates no folder by listing", () => {
    const root = appDir();
    expect(createThreadStore(root).list()).toEqual([]);
    expect(existsSync(join(root, THREADS_DIR))).toBe(false);
  });

  it("keeps the file JSON and readable by Claude Code's user only", () => {
    const root = appDir();
    const thread = createThreadStore(root).create("x");
    const raw = readFileSync(join(root, THREADS_DIR, `${thread.id}.json`), "utf8");
    expect(JSON.parse(raw)).toMatchObject({ version: 1, id: thread.id, title: "x" });
  });
});

describe("threads: titleFrom", () => {
  it("is the prompt's first line, trimmed and cut at a word near 60 characters", () => {
    expect(titleFrom("  Add a watchlist\nwith emails")).toBe("Add a watchlist");
    const long = "Sellers should be able to rent items out for events with a deposit held";
    const title = titleFrom(long);
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);
    expect(titleFrom("   ")).toBe("New thread");
  });
});
