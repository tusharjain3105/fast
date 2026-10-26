// Where `fast dev` keeps caught mail (PRD-151 FR5): one JSON line per message in
// .fast/dev-mail.jsonl. Outside the app's database, so the catcher never adds a table
// to it, and it survives a dev server restart.

import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { DevMailRecord } from "../../core/src/flow/dev-mail";

export interface DevMailFile {
  save(record: DevMailRecord): void;
  /** Newest first. */
  list(): DevMailRecord[];
  hasMail(): boolean;
  clear(): void;
}

export interface DevMailFileOptions {
  /** How many messages a trim keeps. */
  readonly keep?: number;
  /** The line count that triggers a trim. */
  readonly trimAt?: number;
}

const FILE = "dev-mail.jsonl";

export function createDevMailFile(root: string, options: DevMailFileOptions = {}): DevMailFile {
  const keep = options.keep ?? 200;
  const trimAt = options.trimAt ?? 500;
  const dir = join(root, ".fast");
  const path = join(dir, FILE);

  // Parsed once per change of the file: Studio asks on every request whether to offer Mail.
  let cache: { readonly stamp: string; readonly records: DevMailRecord[] } | null = null;

  function stamp(): string | null {
    try {
      const info = statSync(path);
      return `${info.mtimeMs}:${info.size}`;
    } catch {
      return null;
    }
  }

  function read(): DevMailRecord[] {
    const current = stamp();
    if (current === null) return [];
    if (cache !== null && Object.is(cache.stamp, current)) return cache.records;
    const records: DevMailRecord[] = [];
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      try {
        records.push(JSON.parse(line) as DevMailRecord);
      } catch {
        // A line cut short by a crash mid-write is skipped, not fatal.
      }
    }
    cache = { stamp: current, records };
    return records;
  }

  return {
    save(record) {
      mkdirSync(dir, { recursive: true });
      appendFileSync(path, `${JSON.stringify(record)}\n`);
      const records = read();
      if (records.length <= trimAt) return;
      const kept = records.slice(-keep);
      writeFileSync(path, kept.map((r) => `${JSON.stringify(r)}\n`).join(""));
    },
    list: () => read().slice().reverse(),
    hasMail: () => read().length > 0,
    clear() {
      rmSync(path, { force: true });
    },
  };
}
