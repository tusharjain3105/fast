import type { Database } from "bun:sqlite";

import { assertSynchronous } from "./store";
import type {
  ClaimQuery,
  EffectAttempt,
  EffectRecord,
  EventRecord,
  EventSenderKind,
  FailingEffect,
  FlowStore,
  LinkRecord,
  LinkResult,
  LinkUse,
  LiveRunGroup,
  RunRecord,
  RunSearch,
  Synchronous,
  TimerFailure,
  TimerRecord,
  TimerTarget,
  VersionRecord,
} from "./store";
import type { FlowData, ListQuery } from "./types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS fast_flow_runs (
  id TEXT PRIMARY KEY,
  flow TEXT NOT NULL,
  version TEXT NOT NULL,
  run_key TEXT NOT NULL,
  state TEXT NOT NULL,
  data TEXT NOT NULL,
  rev INTEGER NOT NULL,
  idle_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  erased_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS fast_flow_runs_live
  ON fast_flow_runs (flow, run_key) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS fast_flow_runs_key ON fast_flow_runs (flow, run_key);
CREATE INDEX IF NOT EXISTS fast_flow_runs_created ON fast_flow_runs (flow, created_at);
CREATE INDEX IF NOT EXISTS fast_flow_runs_idle
  ON fast_flow_runs (idle_at) WHERE idle_at IS NOT NULL AND ended_at IS NULL;

CREATE TABLE IF NOT EXISTS fast_flow_events (
  run_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  input TEXT,
  result TEXT,
  actor TEXT,
  sender TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (run_id, event_id)
);

CREATE TABLE IF NOT EXISTS fast_flow_timers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  state_entry INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  target TEXT NOT NULL,
  lease_until INTEGER,
  fired_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  first_attempt_at INTEGER,
  last_error TEXT,
  failed_at INTEGER
);
CREATE INDEX IF NOT EXISTS fast_flow_timers_run ON fast_flow_timers (run_id);
CREATE INDEX IF NOT EXISTS fast_flow_timers_due ON fast_flow_timers (due_at)
  WHERE fired_at IS NULL AND failed_at IS NULL AND lease_until IS NULL;
CREATE INDEX IF NOT EXISTS fast_flow_timers_leased ON fast_flow_timers (lease_until)
  WHERE fired_at IS NULL AND failed_at IS NULL AND lease_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS fast_flow_effects (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  name TEXT NOT NULL,
  args TEXT,
  key TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  lease_until INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  first_attempt_at INTEGER
);
CREATE INDEX IF NOT EXISTS fast_flow_effects_run ON fast_flow_effects (run_id);
CREATE INDEX IF NOT EXISTS fast_flow_effects_due ON fast_flow_effects (next_at)
  WHERE status = 'queued' AND lease_until IS NULL;
CREATE INDEX IF NOT EXISTS fast_flow_effects_leased ON fast_flow_effects (lease_until)
  WHERE status = 'queued' AND lease_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS fast_flow_links (
  hash TEXT PRIMARY KEY,
  flow TEXT NOT NULL,
  run_id TEXT NOT NULL,
  event TEXT NOT NULL,
  mode TEXT NOT NULL,
  page TEXT NOT NULL,
  device TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  code_hash TEXT,
  code_tries INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  used_by TEXT,
  result TEXT
);
CREATE INDEX IF NOT EXISTS fast_flow_links_run ON fast_flow_links (run_id);
CREATE INDEX IF NOT EXISTS fast_flow_links_expires ON fast_flow_links (expires_at);

CREATE TABLE IF NOT EXISTS fast_flow_handoffs (
  run_id TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (run_id, secret_hash)
);

CREATE TABLE IF NOT EXISTS fast_flow_versions (
  flow TEXT NOT NULL,
  version TEXT NOT NULL,
  code TEXT,
  created_at INTEGER NOT NULL,
  retired_at INTEGER,
  PRIMARY KEY (flow, version)
);
`;

// Indexes that need a column a database made before it lacks; created after the upgrade.
const LATE_INDEXES = `
CREATE INDEX IF NOT EXISTS fast_flow_runs_state ON fast_flow_runs (flow, state, created_at);
CREATE INDEX IF NOT EXISTS fast_flow_runs_ended ON fast_flow_runs (flow, ended_at)
  WHERE ended_at IS NOT NULL AND erased_at IS NULL;
`;

// A database made by an earlier build of the engine gains the columns added since.
function upgradeSchema(db: Database): void {
  const columns = db.query("PRAGMA table_info(fast_flow_runs)").all() as { name: string }[];
  if (!columns.some((column) => Object.is(column.name, "erased_at"))) {
    db.exec("ALTER TABLE fast_flow_runs ADD COLUMN erased_at INTEGER");
  }
  const stateIndex = db.query("PRAGMA index_info(fast_flow_runs_state)").all() as {
    name: string;
  }[];
  // The first (flow, state) index cannot serve list()'s ordering; replace it.
  if (stateIndex.length === 2) db.exec("DROP INDEX fast_flow_runs_state");
  db.exec(LATE_INDEXES);
}

interface RunRow {
  id: string;
  flow: string;
  version: string;
  run_key: string;
  state: string;
  data: string;
  rev: number;
  idle_at: number | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
  erased_at: number | null;
}

interface VersionRow {
  flow: string;
  version: string;
  code: string | null;
  created_at: number;
  retired_at: number | null;
}

interface EventRow {
  run_id: string;
  event_id: string;
  name: string;
  input: string | null;
  result: string | null;
  actor: string | null;
  sender: string;
  at: number;
}

interface TimerRow {
  id: string;
  run_id: string;
  state_entry: number;
  due_at: number;
  target: string;
  lease_until: number | null;
  fired_at: number | null;
  attempts: number;
  first_attempt_at: number | null;
  last_error: string | null;
  failed_at: number | null;
}

interface EffectRow {
  id: string;
  run_id: string;
  step: number;
  name: string;
  args: string | null;
  key: string;
  status: string;
  attempts: number;
  next_at: number;
  lease_until: number | null;
  last_error: string | null;
  created_at: number;
  first_attempt_at: number | null;
}

function toRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    flow: row.flow,
    version: row.version,
    key: row.run_key,
    state: row.state,
    data: JSON.parse(row.data) as FlowData,
    rev: row.rev,
    idleAt: row.idle_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    erasedAt: row.erased_at,
  };
}

function toVersion(row: VersionRow): VersionRecord {
  return {
    flow: row.flow,
    version: row.version,
    code: row.code,
    createdAt: row.created_at,
    retiredAt: row.retired_at,
  };
}

const MAX_LIST = 1000;

// A NaN would bind as NULL and drop LIMIT; the engine refuses one, the store falls back.
function wholeOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.floor(value) : fallback;
}
const DEFAULT_LIST = 50;

const LIST_ORDER = {
  newest: "created_at DESC, rowid DESC",
  oldest: "created_at ASC, rowid ASC",
  updated: "updated_at DESC, rowid DESC",
} as const;

// Search text is matched literally: % and _ are not wildcards to the person typing.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function parseJson(text: string | null): unknown {
  return text === null ? null : (JSON.parse(text) as unknown);
}

function toJson(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function toEvent(row: EventRow): EventRecord {
  return {
    runId: row.run_id,
    eventId: row.event_id,
    name: row.name,
    input: parseJson(row.input),
    result: parseJson(row.result),
    actor: row.actor,
    sender: row.sender as EventSenderKind,
    at: row.at,
  };
}

function toTimer(row: TimerRow): TimerRecord {
  return {
    id: row.id,
    runId: row.run_id,
    stateEntry: row.state_entry,
    dueAt: row.due_at,
    target: JSON.parse(row.target) as TimerTarget,
    leaseUntil: row.lease_until,
    firedAt: row.fired_at,
    attempts: row.attempts,
    firstAttemptAt: row.first_attempt_at,
    lastError: row.last_error,
    failedAt: row.failed_at,
  };
}

function toEffect(row: EffectRow): EffectRecord {
  return {
    id: row.id,
    runId: row.run_id,
    step: row.step,
    name: row.name,
    // SQL NULL is "no args"; JSON null is stored as the text "null".
    args: row.args === null ? undefined : (JSON.parse(row.args) as unknown),
    key: row.key,
    status: row.status as EffectRecord["status"],
    attempts: row.attempts,
    nextAt: row.next_at,
    leaseUntil: row.lease_until,
    lastError: row.last_error,
    createdAt: row.created_at,
    firstAttemptAt: row.first_attempt_at,
  };
}

// One claim, for timers or effects: select due rows, fail those tried past the limit,
// lease and count a try on the rest.
interface ClaimShape {
  readonly table: "fast_flow_timers" | "fast_flow_effects";
  readonly due: string;
  readonly live: string;
}

interface ClaimedRow {
  id: string;
  attempts: number;
  first_attempt_at: number | null;
  last_error: string | null;
  lease_until: number | null;
}

// The flows a claim covers, as one bound parameter read with json_each.
function flowList(flows: readonly string[]): string {
  return JSON.stringify(flows);
}

export interface SqliteFlowStoreOptions {
  /** False for the app's own database, so `close()` leaves it open for the app. */
  readonly ownsDatabase?: boolean;
  /**
   * False never creates or upgrades a table or index (`fast flows --db` on a production
   * file); a schema older than this engine's throws instead. Default true.
   */
  readonly migrate?: boolean;
}

// The columns each table needs; a database missing any predates this engine.
const REQUIRED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  fast_flow_runs: [
    "id",
    "flow",
    "version",
    "run_key",
    "state",
    "data",
    "rev",
    "idle_at",
    "created_at",
    "updated_at",
    "ended_at",
    "erased_at",
  ],
  fast_flow_events: ["run_id", "event_id", "name", "input", "result", "actor", "sender", "at"],
  fast_flow_timers: [
    "id",
    "run_id",
    "state_entry",
    "due_at",
    "target",
    "lease_until",
    "fired_at",
    "attempts",
    "first_attempt_at",
    "last_error",
    "failed_at",
  ],
  fast_flow_effects: [
    "id",
    "run_id",
    "step",
    "name",
    "args",
    "key",
    "status",
    "attempts",
    "next_at",
    "lease_until",
    "last_error",
    "created_at",
    "first_attempt_at",
  ],
  fast_flow_versions: ["flow", "version", "code", "created_at", "retired_at"],
  fast_flow_links: [
    "hash",
    "flow",
    "run_id",
    "event",
    "mode",
    "page",
    "device",
    "created_at",
    "expires_at",
    "code_hash",
    "code_tries",
    "used_at",
    "used_by",
    "result",
  ],
  fast_flow_handoffs: ["run_id", "secret_hash", "at"],
};

interface LinkRow {
  hash: string;
  flow: string;
  run_id: string;
  event: string;
  mode: string;
  page: string;
  device: string | null;
  created_at: number;
  expires_at: number;
  code_hash: string | null;
  code_tries: number;
  used_at: number | null;
  used_by: string | null;
  result: string | null;
}

function toLink(row: LinkRow): LinkRecord {
  return {
    hash: row.hash,
    flow: row.flow,
    runId: row.run_id,
    event: row.event,
    mode: row.mode as LinkRecord["mode"],
    page: row.page,
    device: row.device,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    codeHash: row.code_hash,
    codeTries: row.code_tries,
    usedAt: row.used_at,
    usedBy: row.used_by as LinkUse | null,
    result: row.result === null ? null : (JSON.parse(row.result) as LinkResult),
  };
}

/** Why `db`'s flow tables are not what this engine reads and writes, or null when they are. */
export function flowSchemaProblem(db: Database): string | null {
  for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
    const columns = (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
      (column) => column.name,
    );
    if (columns.length === 0) return `table ${table} is missing`;
    const missing = required.filter((name) => !columns.includes(name));
    if (missing.length > 0) return `table ${table} lacks ${missing.join(", ")}`;
  }
  return null;
}

/** A flow store on a `bun:sqlite` database; creates the flow tables if they are missing. */
export function createSqliteFlowStore(
  db: Database,
  options: SqliteFlowStoreOptions = {},
): FlowStore {
  const ownsDatabase = options.ownsDatabase ?? true;
  if (options.migrate === false) {
    const problem = flowSchemaProblem(db);
    if (problem !== null) {
      throw new Error(
        `the flow schema is older than this engine (${problem}); start the app with this Fast ` +
          "version (fast start) to upgrade it, then try again",
      );
    }
  } else {
    db.exec(SCHEMA);
    upgradeSchema(db);
  }
  let depth = 0;

  function transaction<T>(fn: () => Synchronous<T>): T {
    function checked(): T {
      const value = fn();
      assertSynchronous(value, "A flow store transaction");
      return value;
    }
    // Nested calls join the outer transaction; bun:sqlite would open a savepoint,
    // which is not needed because a step either commits whole or not at all.
    if (depth > 0) return checked();
    depth += 1;
    try {
      return db.transaction(checked).immediate();
    } finally {
      depth -= 1;
    }
  }

  function getRun(id: string): RunRecord | null {
    const row = db.query("SELECT * FROM fast_flow_runs WHERE id = ?").get(id) as RunRow | null;
    return row === null ? null : toRun(row);
  }

  function findLiveRun(flow: string, key: string): RunRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_runs WHERE flow = ? AND run_key = ? AND ended_at IS NULL")
      .get(flow, key) as RunRow | null;
    return row === null ? null : toRun(row);
  }

  function insertRun(run: RunRecord): boolean {
    // OR IGNORE turns the live-key unique index into a false return, not a throw.
    const result = db
      .query(
        `INSERT OR IGNORE INTO fast_flow_runs
          (id, flow, version, run_key, state, data, rev, idle_at, created_at, updated_at, ended_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.flow,
        run.version,
        run.key,
        run.state,
        JSON.stringify(run.data),
        run.rev,
        run.idleAt,
        run.createdAt,
        run.updatedAt,
        run.endedAt,
      );
    return result.changes === 1;
  }

  function updateRun(run: RunRecord, expectedRev: number): boolean {
    const result = db
      .query(
        `UPDATE fast_flow_runs
          SET version = ?, state = ?, data = ?, rev = ?, idle_at = ?, updated_at = ?, ended_at = ?
          WHERE id = ? AND rev = ?`,
      )
      .run(
        run.version,
        run.state,
        JSON.stringify(run.data),
        run.rev,
        run.idleAt,
        run.updatedAt,
        run.endedAt,
        run.id,
        expectedRev,
      );
    return result.changes === 1;
  }

  function listIdleRuns(now: number, limit: number, flows: readonly string[]): RunRecord[] {
    if (flows.length === 0) return [];
    const rows = db
      .query(
        `SELECT * FROM fast_flow_runs
          WHERE idle_at IS NOT NULL AND ended_at IS NULL AND idle_at <= ?
            AND flow IN (SELECT value FROM json_each(?))
          ORDER BY idle_at LIMIT ?`,
      )
      .all(now, flowList(flows), limit) as RunRow[];
    return rows.map(toRun);
  }

  function listRuns(flow: string, query: ListQuery): RunRecord[] {
    const where = ["flow = ?", "erased_at IS NULL"];
    const params: (string | number)[] = [flow];
    const states =
      query.state === undefined
        ? []
        : typeof query.state === "string"
          ? [query.state]
          : query.state;
    if (states.length > 0) {
      where.push(`state IN (${states.map(() => "?").join(", ")})`);
      params.push(...states);
    }
    if (query.live !== undefined)
      where.push(query.live ? "ended_at IS NULL" : "ended_at IS NOT NULL");
    if (query.version !== undefined) {
      where.push("version = ?");
      params.push(query.version);
    }
    const limit = Math.min(Math.max(0, wholeOr(query.limit, DEFAULT_LIST)), MAX_LIST);
    const offset = Math.max(0, wholeOr(query.offset, 0));
    const name = query.order ?? "newest";
    const order = Object.hasOwn(LIST_ORDER, name) ? LIST_ORDER[name] : LIST_ORDER.newest;
    const rows = db
      .query(
        `SELECT * FROM fast_flow_runs WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as RunRow[];
    return rows.map(toRun);
  }

  function searchRuns(query: RunSearch): RunRecord[] {
    const where = ["erased_at IS NULL"];
    const params: (string | number)[] = [];
    if (query.flow !== undefined) {
      where.push("flow = ?");
      params.push(query.flow);
    }
    if (query.state !== undefined) {
      where.push("state = ?");
      params.push(query.state);
    }
    if (query.live !== undefined)
      where.push(query.live ? "ended_at IS NULL" : "ended_at IS NOT NULL");
    const text = query.text?.trim() ?? "";
    if (text !== "") {
      const like = `%${escapeLike(text)}%`;
      where.push(
        "(id = ? OR id LIKE ? ESCAPE '\\' OR run_key LIKE ? ESCAPE '\\' OR data LIKE ? ESCAPE '\\')",
      );
      params.push(text, `${escapeLike(text)}%`, like, like);
    }
    const limit = Math.min(Math.max(0, wholeOr(query.limit, DEFAULT_LIST)), MAX_LIST);
    const rows = db
      .query(
        `SELECT * FROM fast_flow_runs WHERE ${where.join(" AND ")}
          ORDER BY updated_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...params, limit) as RunRow[];
    return rows.map(toRun);
  }

  function listRunsByKey(flow: string, key: string): RunRecord[] {
    const rows = db
      .query("SELECT * FROM fast_flow_runs WHERE flow = ? AND run_key = ? ORDER BY created_at")
      .all(flow, key) as RunRow[];
    return rows.map(toRun);
  }

  function liveRunGroups(): LiveRunGroup[] {
    return db
      .query(
        `SELECT flow, version, state, COUNT(*) AS count FROM fast_flow_runs
          WHERE ended_at IS NULL GROUP BY flow, version, state ORDER BY flow, state, version`,
      )
      .all() as LiveRunGroup[];
  }

  function listLiveRuns(
    flow: string,
    filter: { readonly version?: string; readonly state?: string },
  ): RunRecord[] {
    const rows = db
      .query(
        `SELECT * FROM fast_flow_runs WHERE flow = ?1 AND ended_at IS NULL
          AND (?2 IS NULL OR version = ?2) AND (?3 IS NULL OR state = ?3)
          ORDER BY created_at, rowid`,
      )
      .all(flow, filter.version ?? null, filter.state ?? null) as RunRow[];
    return rows.map(toRun);
  }

  function eraseRun(id: string, now: number): boolean {
    const changed = db
      .query(
        `UPDATE fast_flow_runs
          SET data = '{}', run_key = id, rev = rev + 1, idle_at = NULL, updated_at = ?1,
              ended_at = COALESCE(ended_at, ?1), erased_at = ?1
          WHERE id = ?2`,
      )
      .run(now, id).changes;
    if (changed === 0) return false;
    db.query("DELETE FROM fast_flow_events WHERE run_id = ?").run(id);
    db.query("DELETE FROM fast_flow_timers WHERE run_id = ?").run(id);
    db.query("DELETE FROM fast_flow_effects WHERE run_id = ?").run(id);
    db.query("DELETE FROM fast_flow_links WHERE run_id = ?").run(id);
    db.query("DELETE FROM fast_flow_handoffs WHERE run_id = ?").run(id);
    return true;
  }

  function insertLink(link: LinkRecord): void {
    db.query(
      `INSERT INTO fast_flow_links (hash, flow, run_id, event, mode, page, device, created_at,
          expires_at, code_hash, code_tries, used_at, used_by, result)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      link.hash,
      link.flow,
      link.runId,
      link.event,
      link.mode,
      link.page,
      link.device,
      link.createdAt,
      link.expiresAt,
      link.codeHash,
      link.codeTries,
      link.usedAt,
      link.usedBy,
      link.result === null ? null : JSON.stringify(link.result),
    );
  }

  function getLink(hash: string): LinkRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_links WHERE hash = ?")
      .get(hash) as LinkRow | null;
    return row === null ? null : toLink(row);
  }

  function useLink(hash: string, at: number, by: LinkUse, result: LinkResult | null): boolean {
    return (
      db
        .query(
          `UPDATE fast_flow_links SET used_at = ?1, used_by = ?2, result = ?3
            WHERE hash = ?4 AND used_at IS NULL`,
        )
        .run(at, by, result === null ? null : JSON.stringify(result), hash).changes > 0
    );
  }

  function setLinkResult(hash: string, result: LinkResult): void {
    db.query("UPDATE fast_flow_links SET result = ? WHERE hash = ?").run(
      JSON.stringify(result),
      hash,
    );
  }

  function liveCodeLinks(runId: string, now: number): LinkRecord[] {
    const rows = db
      .query(
        `SELECT * FROM fast_flow_links
          WHERE run_id = ?1 AND mode = 'code' AND used_at IS NULL AND expires_at > ?2
          ORDER BY created_at`,
      )
      .all(runId, now) as LinkRow[];
    return rows.map(toLink);
  }

  function missLinkCode(hash: string, max: number, now: number): number {
    return transaction((): number => {
      db.query(
        "UPDATE fast_flow_links SET code_tries = code_tries + 1 WHERE hash = ? AND used_at IS NULL",
      ).run(hash);
      const row = db.query("SELECT code_tries FROM fast_flow_links WHERE hash = ?").get(hash) as {
        code_tries: number;
      } | null;
      const tries = row?.code_tries ?? 0;
      if (tries >= max) useLink(hash, now, "burned", null);
      return tries;
    });
  }

  function purgeLinks(before: number): number {
    return db
      .query(
        `DELETE FROM fast_flow_links
          WHERE (used_at IS NOT NULL AND used_at < ?1) OR expires_at < ?1`,
      )
      .run(before).changes;
  }

  function addHandoff(runId: string, secretHash: string, at: number): void {
    db.query(
      "INSERT OR IGNORE INTO fast_flow_handoffs (run_id, secret_hash, at) VALUES (?, ?, ?)",
    ).run(runId, secretHash, at);
  }

  function listHandoffs(runId: string): string[] {
    const rows = db
      .query("SELECT secret_hash FROM fast_flow_handoffs WHERE run_id = ? ORDER BY at")
      .all(runId) as { secret_hash: string }[];
    return rows.map((row) => row.secret_hash);
  }

  function removeHandoff(runId: string, secretHash: string): void {
    db.query("DELETE FROM fast_flow_handoffs WHERE run_id = ? AND secret_hash = ?").run(
      runId,
      secretHash,
    );
  }

  function purgeEndedRuns(flow: string, endedBefore: number, now: number, limit: number): number {
    const ids = db
      .query(
        `SELECT id FROM fast_flow_runs
          WHERE flow = ?1 AND ended_at IS NOT NULL AND erased_at IS NULL AND ended_at <= ?2
            AND NOT EXISTS (
              SELECT 1 FROM fast_flow_effects AS e WHERE e.run_id = fast_flow_runs.id AND e.status = 'queued'
            )
          ORDER BY ended_at LIMIT ?3`,
      )
      .all(flow, endedBefore, limit) as { id: string }[];
    if (ids.length === 0) return 0;
    return transaction(() => ids.filter((row) => eraseRun(row.id, now)).length);
  }

  function saveLatestVersion(version: VersionRecord): boolean {
    // A rollback redeploys a version whose code retirement may have deleted.
    const result = db
      .query(
        `INSERT INTO fast_flow_versions (flow, version, code, created_at, retired_at)
          VALUES (?1, ?2, ?3, ?4, NULL)
          ON CONFLICT (flow, version) DO UPDATE
            SET code = COALESCE(fast_flow_versions.code, excluded.code), retired_at = NULL
            WHERE fast_flow_versions.code IS NULL OR fast_flow_versions.retired_at IS NOT NULL`,
      )
      .run(version.flow, version.version, version.code, version.createdAt);
    return result.changes === 1;
  }

  function getVersion(flow: string, version: string): VersionRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_versions WHERE flow = ? AND version = ?")
      .get(flow, version) as VersionRow | null;
    return row === null ? null : toVersion(row);
  }

  function listVersions(flow?: string): VersionRecord[] {
    const rows = db
      .query(
        "SELECT * FROM fast_flow_versions WHERE ?1 IS NULL OR flow = ?1 ORDER BY flow, created_at",
      )
      .all(flow ?? null) as VersionRow[];
    return rows.map(toVersion);
  }

  function retireVersions(
    flow: string,
    latest: string,
    now: number,
    retainMs: number,
  ): { retired: string[]; purged: string[] } {
    return transaction(() => {
      const inUse = `EXISTS (SELECT 1 FROM fast_flow_runs r
        WHERE r.flow = v.flow AND r.version = v.version AND r.ended_at IS NULL)`;
      db.query(
        `UPDATE fast_flow_versions AS v SET retired_at = NULL
          WHERE v.flow = ?1 AND v.retired_at IS NOT NULL
            AND (v.version = ?2 OR (v.code IS NOT NULL AND ${inUse}))`,
      ).run(flow, latest);
      const retired = db
        .query(
          `UPDATE fast_flow_versions AS v SET retired_at = ?3
            WHERE v.flow = ?1 AND v.version <> ?2 AND v.retired_at IS NULL AND NOT ${inUse}
            RETURNING version`,
        )
        .all(flow, latest, now) as { version: string }[];
      const purged = db
        .query(
          `UPDATE fast_flow_versions SET code = NULL
            WHERE flow = ?1 AND version <> ?2 AND retired_at IS NOT NULL AND retired_at <= ?3
              AND code IS NOT NULL
            RETURNING version`,
        )
        .all(flow, latest, now - retainMs) as { version: string }[];
      return {
        retired: retired.map((row) => row.version),
        purged: purged.map((row) => row.version),
      };
    });
  }

  function findEndedRunEvent(flow: string, key: string, eventId: string): EventRecord | null {
    const row = db
      .query(
        `SELECT e.* FROM fast_flow_runs AS r
          JOIN fast_flow_events AS e ON e.run_id = r.id AND e.event_id = ?3
          WHERE r.flow = ?1 AND r.run_key = ?2 AND r.ended_at IS NOT NULL
          ORDER BY r.ended_at DESC, r.rowid DESC LIMIT 1`,
      )
      .get(flow, key, eventId) as EventRow | null;
    return row === null ? null : toEvent(row);
  }

  function getEvent(runId: string, eventId: string): EventRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_events WHERE run_id = ? AND event_id = ?")
      .get(runId, eventId) as EventRow | null;
    return row === null ? null : toEvent(row);
  }

  function insertEvent(event: EventRecord): void {
    db.query(
      `INSERT INTO fast_flow_events (run_id, event_id, name, input, result, actor, sender, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      event.runId,
      event.eventId,
      event.name,
      toJson(event.input),
      toJson(event.result),
      event.actor,
      event.sender,
      event.at,
    );
  }

  function listEvents(runId: string): EventRecord[] {
    const rows = db
      .query("SELECT * FROM fast_flow_events WHERE run_id = ? ORDER BY at, rowid")
      .all(runId) as EventRow[];
    return rows.map(toEvent);
  }

  function lastEventAt(runId: string, name: string): number | null {
    const row = db
      .query("SELECT MAX(at) AS at FROM fast_flow_events WHERE run_id = ? AND name = ?")
      .get(runId, name) as { at: number | null };
    return row.at;
  }

  function insertTimer(timer: TimerRecord): void {
    db.query(
      `INSERT INTO fast_flow_timers
        (id, run_id, state_entry, due_at, target, lease_until, fired_at, attempts,
         first_attempt_at, last_error, failed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      timer.id,
      timer.runId,
      timer.stateEntry,
      timer.dueAt,
      JSON.stringify(timer.target),
      timer.leaseUntil,
      timer.firedAt,
      timer.attempts,
      timer.firstAttemptAt,
      timer.lastError,
      timer.failedAt,
    );
  }

  function listTimers(runId: string): TimerRecord[] {
    const rows = db
      .query("SELECT * FROM fast_flow_timers WHERE run_id = ? ORDER BY due_at, rowid")
      .all(runId) as TimerRow[];
    return rows.map(toTimer);
  }

  function deleteTimers(runId: string): number {
    return db.query("DELETE FROM fast_flow_timers WHERE run_id = ?").run(runId).changes;
  }

  function shiftTimers(runId: string, ms: number): number {
    return db
      .query(
        `UPDATE fast_flow_timers SET due_at = due_at - ?1
          WHERE run_id = ?2 AND fired_at IS NULL AND failed_at IS NULL AND lease_until IS NULL`,
      )
      .run(ms, runId).changes;
  }

  function getTimer(id: string): TimerRecord | null {
    const row = db.query("SELECT * FROM fast_flow_timers WHERE id = ?").get(id) as TimerRow | null;
    return row === null ? null : toTimer(row);
  }

  function deleteTimer(id: string): void {
    db.query("DELETE FROM fast_flow_timers WHERE id = ?").run(id);
  }

  function markTimerFired(id: string, at: number): void {
    db.query("UPDATE fast_flow_timers SET fired_at = ?, lease_until = NULL WHERE id = ?").run(
      at,
      id,
    );
  }

  function claim<R extends ClaimedRow>(shape: ClaimShape, query: ClaimQuery): R[] {
    if (query.flows.length === 0) return [];
    const { now, retry } = query;
    return transaction(() => {
      const rows = db
        .query(
          `SELECT x.* FROM ${shape.table} x JOIN fast_flow_runs r ON r.id = x.run_id
            WHERE ${shape.live} AND x.${shape.due} <= ?1
              AND (x.lease_until IS NULL OR x.lease_until <= ?1)
              AND r.flow IN (SELECT value FROM json_each(?2))
            ORDER BY x.${shape.due}, x.rowid LIMIT ?3`,
        )
        .all(now, flowList(query.flows), query.limit) as R[];
      const failed = shape.table === "fast_flow_timers" ? "failed_at = ?1" : "status = 'failed'";
      const giveUp = db.query(
        `UPDATE ${shape.table} SET ${failed}, last_error = ?2, lease_until = NULL WHERE id = ?3`,
      );
      const lease = db.query(
        `UPDATE ${shape.table} SET lease_until = ?, attempts = ?, first_attempt_at = ? WHERE id = ?`,
      );
      const claimed: R[] = [];
      for (const row of rows) {
        const firstAttemptAt = row.first_attempt_at ?? now;
        // Tried before and past the limit: the process died during each try.
        if (row.attempts > 0 && now - firstAttemptAt > retry.giveUpMs) {
          const reason = `gave up after ${row.attempts} tries; the runner stopped during the last`;
          giveUp.run(now, row.last_error ?? reason, row.id);
          continue;
        }
        const attempts = row.attempts + 1;
        const leaseUntil = now + Math.max(query.leaseMs, retry.delay(attempts));
        lease.run(leaseUntil, attempts, firstAttemptAt, row.id);
        claimed.push({
          ...row,
          lease_until: leaseUntil,
          attempts,
          first_attempt_at: firstAttemptAt,
        });
      }
      return claimed;
    });
  }

  function claimTimers(query: ClaimQuery): TimerRecord[] {
    const shape: ClaimShape = {
      table: "fast_flow_timers",
      due: "due_at",
      live: "x.fired_at IS NULL AND x.failed_at IS NULL",
    };
    return claim<TimerRow & ClaimedRow>(shape, query).map(toTimer);
  }

  function failTimer(failure: TimerFailure): boolean {
    const result =
      failure.retryAt === null
        ? db
            .query(
              `UPDATE fast_flow_timers SET failed_at = ?, last_error = ?, lease_until = NULL
                WHERE id = ? AND lease_until = ?`,
            )
            .run(failure.now, failure.lastError, failure.id, failure.leaseUntil)
        : db
            .query(
              `UPDATE fast_flow_timers SET lease_until = ?, last_error = ?
                WHERE id = ? AND lease_until = ?`,
            )
            .run(failure.retryAt, failure.lastError, failure.id, failure.leaseUntil);
    return result.changes === 1;
  }

  function insertEffect(effect: EffectRecord): void {
    db.query(
      `INSERT INTO fast_flow_effects
        (id, run_id, step, name, args, key, status, attempts, next_at, lease_until, last_error,
         created_at, first_attempt_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      effect.id,
      effect.runId,
      effect.step,
      effect.name,
      effect.args === undefined ? null : JSON.stringify(effect.args),
      effect.key,
      effect.status,
      effect.attempts,
      effect.nextAt,
      effect.leaseUntil,
      effect.lastError,
      effect.createdAt,
      effect.firstAttemptAt,
    );
  }

  function getEffect(id: string): EffectRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_effects WHERE id = ?")
      .get(id) as EffectRow | null;
    return row === null ? null : toEffect(row);
  }

  function claimEffects(query: ClaimQuery): EffectRecord[] {
    const shape: ClaimShape = {
      table: "fast_flow_effects",
      due: "next_at",
      live: "x.status = 'queued'",
    };
    return claim<EffectRow & ClaimedRow>(shape, query).map(toEffect);
  }

  function retryEffect(id: string, now: number): boolean {
    // A queued effect whose lease has not lapsed is running now; it is left alone.
    const result = db
      .query(
        `UPDATE fast_flow_effects
          SET status = 'queued', attempts = 0, next_at = ?1, lease_until = NULL, first_attempt_at = NULL
          WHERE id = ?2 AND (status = 'failed' OR (status = 'queued' AND last_error IS NOT NULL
            AND (lease_until IS NULL OR lease_until <= ?1)))`,
      )
      .run(now, id);
    return result.changes === 1;
  }

  function listFailingEffects(query: {
    readonly flow?: string;
    readonly limit?: number;
  }): FailingEffect[] {
    const limit = Math.min(Math.max(0, wholeOr(query.limit, DEFAULT_LIST)), MAX_LIST);
    const rows = db
      .query(
        `SELECT e.*, r.flow AS flow FROM fast_flow_effects e JOIN fast_flow_runs r ON r.id = e.run_id
          WHERE (e.status = 'failed' OR (e.status = 'queued' AND e.last_error IS NOT NULL))
            AND (?1 IS NULL OR r.flow = ?1)
          ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?2`,
      )
      .all(query.flow ?? null, limit) as (EffectRow & { flow: string })[];
    return rows.map((row) => ({ ...toEffect(row), flow: row.flow }));
  }

  function finishEffect(attempt: EffectAttempt): boolean {
    const result = db
      .query(
        `UPDATE fast_flow_effects
          SET status = ?, attempts = ?, next_at = ?, last_error = ?, lease_until = NULL
          WHERE id = ? AND lease_until = ?`,
      )
      .run(
        attempt.status,
        attempt.attempts,
        attempt.nextAt,
        attempt.lastError,
        attempt.id,
        attempt.leaseUntil,
      );
    return result.changes === 1;
  }

  function leaseTable(kind: "timer" | "effect"): string {
    return Object.is(kind, "timer") ? "fast_flow_timers" : "fast_flow_effects";
  }

  function releaseLease(kind: "timer" | "effect", id: string, leaseUntil: number): void {
    db.query(
      `UPDATE ${leaseTable(kind)} SET lease_until = NULL WHERE id = ? AND lease_until = ?`,
    ).run(id, leaseUntil);
  }

  function renewLease(
    kind: "timer" | "effect",
    id: string,
    leaseUntil: number,
    next: number,
  ): boolean {
    const result = db
      .query(`UPDATE ${leaseTable(kind)} SET lease_until = ? WHERE id = ? AND lease_until = ?`)
      .run(next, id, leaseUntil);
    return result.changes === 1;
  }

  // Each query walks one partial index in order and stops at the first row of a known flow.
  const NEXT_DUE = [
    `SELECT t.due_at AS due FROM fast_flow_timers t JOIN fast_flow_runs r ON r.id = t.run_id
      WHERE t.fired_at IS NULL AND t.failed_at IS NULL AND t.lease_until IS NULL
        AND r.flow IN (SELECT value FROM json_each(?1))
      ORDER BY t.due_at LIMIT 1`,
    // A claim leases a row only once it is due, so a lease always ends after the due time.
    `SELECT t.lease_until AS due FROM fast_flow_timers t JOIN fast_flow_runs r ON r.id = t.run_id
      WHERE t.fired_at IS NULL AND t.failed_at IS NULL AND t.lease_until IS NOT NULL
        AND r.flow IN (SELECT value FROM json_each(?1))
      ORDER BY t.lease_until LIMIT 1`,
    `SELECT e.next_at AS due FROM fast_flow_effects e JOIN fast_flow_runs r ON r.id = e.run_id
      WHERE e.status = 'queued' AND e.lease_until IS NULL
        AND r.flow IN (SELECT value FROM json_each(?1))
      ORDER BY e.next_at LIMIT 1`,
    `SELECT e.lease_until AS due FROM fast_flow_effects e JOIN fast_flow_runs r ON r.id = e.run_id
      WHERE e.status = 'queued' AND e.lease_until IS NOT NULL
        AND r.flow IN (SELECT value FROM json_each(?1))
      ORDER BY e.lease_until LIMIT 1`,
    `SELECT idle_at AS due FROM fast_flow_runs
      WHERE idle_at IS NOT NULL AND ended_at IS NULL
        AND flow IN (SELECT value FROM json_each(?1))
      ORDER BY idle_at LIMIT 1`,
  ];

  function nextDueAt(flows: readonly string[]): number | null {
    if (flows.length === 0) return null;
    const list = flowList(flows);
    let earliest: number | null = null;
    for (const sql of NEXT_DUE) {
      const row = db.query(sql).get(list) as { due: number } | null;
      if (row !== null && (earliest === null || row.due < earliest)) earliest = row.due;
    }
    return earliest;
  }

  function listEffects(runId: string): EffectRecord[] {
    const rows = db
      .query("SELECT * FROM fast_flow_effects WHERE run_id = ? ORDER BY rowid")
      .all(runId) as EffectRow[];
    return rows.map(toEffect);
  }

  return {
    kind: "sqlite",
    transaction,
    database: db,
    getRun,
    findLiveRun,
    insertRun,
    updateRun,
    listIdleRuns,
    listRuns,
    searchRuns,
    listRunsByKey,
    liveRunGroups,
    listLiveRuns,
    eraseRun,
    purgeEndedRuns,
    saveLatestVersion,
    getVersion,
    listVersions,
    retireVersions,
    getEvent,
    findEndedRunEvent,
    insertEvent,
    listEvents,
    lastEventAt,
    insertTimer,
    listTimers,
    deleteTimers,
    shiftTimers,
    getTimer,
    deleteTimer,
    markTimerFired,
    claimTimers,
    failTimer,
    insertEffect,
    listEffects,
    getEffect,
    claimEffects,
    retryEffect,
    listFailingEffects,
    finishEffect,
    releaseLease,
    renewLease,
    nextDueAt,
    insertLink,
    getLink,
    useLink,
    setLinkResult,
    liveCodeLinks,
    missLinkCode,
    purgeLinks,
    addHandoff,
    listHandoffs,
    removeHandoff,
    close: () => {
      if (ownsDatabase) db.close();
    },
  };
}
