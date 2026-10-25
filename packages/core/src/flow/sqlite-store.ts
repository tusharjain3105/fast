import type { Database } from "bun:sqlite";

import { assertSynchronous } from "./store";
import type {
  ClaimQuery,
  EffectAttempt,
  EffectRecord,
  EventRecord,
  EventSenderKind,
  FlowStore,
  RunRecord,
  Synchronous,
  TimerRecord,
  TimerTarget,
} from "./store";
import type { FlowData } from "./types";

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
  ended_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS fast_flow_runs_live
  ON fast_flow_runs (flow, run_key) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS fast_flow_runs_state ON fast_flow_runs (flow, state);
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
  fired_at INTEGER
);
CREATE INDEX IF NOT EXISTS fast_flow_timers_run ON fast_flow_timers (run_id);
CREATE INDEX IF NOT EXISTS fast_flow_timers_due ON fast_flow_timers (due_at) WHERE fired_at IS NULL;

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
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fast_flow_effects_run ON fast_flow_effects (run_id);
CREATE INDEX IF NOT EXISTS fast_flow_effects_due ON fast_flow_effects (next_at) WHERE status = 'queued';
`;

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
  };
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
  };
}

// The flows a claim covers, as one bound parameter read with json_each.
function flowList(flows: readonly string[]): string {
  return JSON.stringify(flows);
}

export interface SqliteFlowStoreOptions {
  /** False for the app's own database, so `close()` leaves it open for the app. */
  readonly ownsDatabase?: boolean;
}

/** A flow store on a `bun:sqlite` database; creates the flow tables if they are missing. */
export function createSqliteFlowStore(
  db: Database,
  options: SqliteFlowStoreOptions = {},
): FlowStore {
  const ownsDatabase = options.ownsDatabase ?? true;
  db.exec(SCHEMA);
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

  function listIdleRuns(now: number, limit: number): RunRecord[] {
    const rows = db
      .query(
        `SELECT * FROM fast_flow_runs
          WHERE idle_at IS NOT NULL AND ended_at IS NULL AND idle_at <= ?
          ORDER BY idle_at LIMIT ?`,
      )
      .all(now, limit) as RunRow[];
    return rows.map(toRun);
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
      `INSERT INTO fast_flow_timers (id, run_id, state_entry, due_at, target, lease_until, fired_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      timer.id,
      timer.runId,
      timer.stateEntry,
      timer.dueAt,
      JSON.stringify(timer.target),
      timer.leaseUntil,
      timer.firedAt,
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

  function claimTimers(query: ClaimQuery): TimerRecord[] {
    if (query.flows.length === 0) return [];
    return transaction(() => {
      const rows = db
        .query(
          `SELECT t.* FROM fast_flow_timers t JOIN fast_flow_runs r ON r.id = t.run_id
            WHERE t.fired_at IS NULL AND t.due_at <= ?1
              AND (t.lease_until IS NULL OR t.lease_until <= ?1)
              AND r.flow IN (SELECT value FROM json_each(?2))
            ORDER BY t.due_at, t.rowid LIMIT ?3`,
        )
        .all(query.now, flowList(query.flows), query.limit) as TimerRow[];
      const lease = db.query("UPDATE fast_flow_timers SET lease_until = ? WHERE id = ?");
      for (const row of rows) lease.run(query.leaseUntil, row.id);
      return rows.map((row) => toTimer({ ...row, lease_until: query.leaseUntil }));
    });
  }

  function insertEffect(effect: EffectRecord): void {
    db.query(
      `INSERT INTO fast_flow_effects
        (id, run_id, step, name, args, key, status, attempts, next_at, lease_until, last_error,
         created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    );
  }

  function getEffect(id: string): EffectRecord | null {
    const row = db
      .query("SELECT * FROM fast_flow_effects WHERE id = ?")
      .get(id) as EffectRow | null;
    return row === null ? null : toEffect(row);
  }

  function claimEffects(query: ClaimQuery): EffectRecord[] {
    if (query.flows.length === 0) return [];
    return transaction(() => {
      const rows = db
        .query(
          `SELECT e.* FROM fast_flow_effects e JOIN fast_flow_runs r ON r.id = e.run_id
            WHERE e.status = 'queued' AND e.next_at <= ?1
              AND (e.lease_until IS NULL OR e.lease_until <= ?1)
              AND r.flow IN (SELECT value FROM json_each(?2))
            ORDER BY e.next_at, e.rowid LIMIT ?3`,
        )
        .all(query.now, flowList(query.flows), query.limit) as EffectRow[];
      const lease = db.query("UPDATE fast_flow_effects SET lease_until = ? WHERE id = ?");
      for (const row of rows) lease.run(query.leaseUntil, row.id);
      return rows.map((row) => toEffect({ ...row, lease_until: query.leaseUntil }));
    });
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

  function releaseLease(kind: "timer" | "effect", id: string, leaseUntil: number): void {
    const table = Object.is(kind, "timer") ? "fast_flow_timers" : "fast_flow_effects";
    db.query(`UPDATE ${table} SET lease_until = NULL WHERE id = ? AND lease_until = ?`).run(
      id,
      leaseUntil,
    );
  }

  function nextDueAt(flows: readonly string[]): number | null {
    if (flows.length === 0) return null;
    // A leased row is due again when its lease lapses.
    const row = db
      .query(
        `SELECT MIN(due) AS due FROM (
          SELECT MAX(t.due_at, COALESCE(t.lease_until, 0)) AS due
            FROM fast_flow_timers t JOIN fast_flow_runs r ON r.id = t.run_id
            WHERE t.fired_at IS NULL AND r.flow IN (SELECT value FROM json_each(?1))
          UNION ALL
          SELECT MAX(e.next_at, COALESCE(e.lease_until, 0))
            FROM fast_flow_effects e JOIN fast_flow_runs r ON r.id = e.run_id
            WHERE e.status = 'queued' AND r.flow IN (SELECT value FROM json_each(?1))
          UNION ALL
          SELECT idle_at FROM fast_flow_runs
            WHERE idle_at IS NOT NULL AND ended_at IS NULL
              AND flow IN (SELECT value FROM json_each(?1))
        )`,
      )
      .get(flowList(flows)) as { due: number | null };
    return row.due;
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
    getEvent,
    insertEvent,
    listEvents,
    lastEventAt,
    insertTimer,
    listTimers,
    deleteTimers,
    getTimer,
    deleteTimer,
    markTimerFired,
    claimTimers,
    insertEffect,
    listEffects,
    getEffect,
    claimEffects,
    finishEffect,
    releaseLease,
    nextDueAt,
    close: () => {
      if (ownsDatabase) db.close();
    },
  };
}
