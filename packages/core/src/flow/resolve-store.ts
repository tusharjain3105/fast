import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import type { DbInstance } from "../db";
import { createSqliteFlowStore } from "./sqlite-store";
import type { FlowStore } from "./store";

export interface ResolveFlowStoreOptions {
  /** The app's root: where `db/index.ts` and `.fast/` live. */
  readonly root: string;
  /** The app's `createDb()` instance, when the caller already has it. */
  readonly db?: DbInstance;
}

export interface ResolvedFlowStore {
  readonly store: FlowStore;
  /** `app`: the app's own database. `file`: `.fast/flows.db`. */
  readonly source: "app" | "file";
  readonly path: string;
}

const DB_ENTRIES = ["db/index.ts", "db/index.js"];

function isDbInstance(value: unknown): value is DbInstance {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<DbInstance>;
  return candidate._db instanceof Database && typeof candidate._config === "object";
}

async function loadAppDb(root: string): Promise<DbInstance | null> {
  const entry = DB_ENTRIES.map((file) => join(root, file)).find((file) => existsSync(file));
  if (entry === undefined) return null;
  const dbModule = (await import(entry)) as Record<string, unknown>;
  const candidate = [dbModule.default, dbModule.db].find(isDbInstance);
  return candidate ?? null;
}

/**
 * The app's database when `db/index.ts` exports a `createDb()` instance, else
 * `.fast/flows.db`. Opening it creates the flow tables, so only an app that runs a
 * flow ever gets them.
 */
export async function resolveFlowStore(
  options: ResolveFlowStoreOptions,
): Promise<ResolvedFlowStore> {
  const appDb = options.db ?? (await loadAppDb(options.root));
  if (appDb !== null) {
    return {
      store: createSqliteFlowStore(appDb._db, { ownsDatabase: false }),
      source: "app",
      path: appDb._config.url,
    };
  }
  const dir = join(options.root, ".fast");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "flows.db");
  const db = new Database(path, { create: true });
  // WAL lets the runner and request handlers read while one writes; NORMAL survives a
  // process crash, which is the durability the engine promises by default.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  return { store: createSqliteFlowStore(db), source: "file", path };
}
