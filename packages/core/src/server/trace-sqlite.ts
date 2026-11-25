// Times bun:sqlite statements for Fast Studio traces (PRD-81).
//
// Apps hand `db._db` around as a plain Database and call query(), prepare() and
// run() on it directly, so the timing has to live on the handle itself. A Proxy
// keeps it a Database (instanceof and types are unchanged) and costs one
// property lookup per call while tracing is off.
//
// The hook is read from a process-global symbol rather than imported, so
// a database layer outside core can report through the same channel without importing it.

import type { Database, Statement } from "bun:sqlite";

import { _noteRenderRead, _renderReadProbeActive } from "../ssr/read-probe";

const SQL_HOOK = Symbol.for("fast.trace.sql");

type SqlHook = (sql: string, durationMs: number, rows?: number) => void;

const STATEMENT_RUNNERS = new Set(["all", "get", "run", "values", "iterate"]);
const DATABASE_RUNNERS = new Set(["run", "exec"]);
const STATEMENT_FACTORIES = new Set(["query", "prepare"]);

// A render that reads the database is not static (PRD-160): the SQL names the read.
function noteDbRead(sql: string): void {
  if (!_renderReadProbeActive()) return;
  const oneLine = sql.replace(/\s+/g, " ").trim();
  _noteRenderRead(
    "load",
    `db query "${oneLine.length > 60 ? `${oneLine.slice(0, 57)}...` : oneLine}"`,
  );
}

function currentHook(): SqlHook | undefined {
  return (globalThis as Record<symbol, unknown>)[SQL_HOOK] as SqlHook | undefined;
}

function rowCount(result: unknown): number | undefined {
  if (Array.isArray(result)) return result.length;
  if (result === null || result === undefined) return 0;
  if (typeof result === "object" && "changes" in result) {
    return Number((result as { changes: number }).changes);
  }
  return 1;
}

function timed<T>(hook: SqlHook, sql: string, run: () => T): T {
  const start = performance.now();
  const result = run();
  hook(sql, performance.now() - start, rowCount(result));
  return result;
}

function instrumentStatement(statement: Statement, sql: string): Statement {
  // One wrapper per method per statement, so a cached statement run in a loop allocates nothing.
  // Made on first method access: a one-shot query().all() pays for no Map. Keyed on the method
  // too, so a method reassigned on the statement is wrapped afresh.
  let wrappers: Map<string | symbol, { method: unknown; wrapper: unknown }> | undefined;
  return new Proxy(statement, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      wrappers ??= new Map();
      const cached = wrappers.get(key);
      if (cached !== undefined && Object.is(cached.method, value)) return cached.wrapper;
      const method = value as (...args: unknown[]) => unknown;
      const wrapper =
        typeof key !== "string" || !STATEMENT_RUNNERS.has(key)
          ? method.bind(target)
          : (...args: unknown[]): unknown => {
              noteDbRead(sql);
              const hook = currentHook();
              if (hook === undefined) return method.apply(target, args);
              return timed(hook, sql, () => method.apply(target, args));
            };
      wrappers.set(key, { method: value, wrapper });
      return wrapper;
    },
  });
}

export function instrumentSqlite(db: Database): Database {
  return new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function" || typeof key !== "string") return value;
      const method = value as (...args: unknown[]) => unknown;

      if (STATEMENT_FACTORIES.has(key)) {
        return (sql: string, ...rest: unknown[]): unknown => {
          noteDbRead(sql);
          return instrumentStatement(method.call(target, sql, ...rest) as Statement, sql);
        };
      }
      if (DATABASE_RUNNERS.has(key)) {
        return (sql: string, ...rest: unknown[]): unknown => {
          noteDbRead(sql);
          const hook = currentHook();
          if (hook === undefined) return method.call(target, sql, ...rest);
          return timed(hook, sql, () => method.call(target, sql, ...rest));
        };
      }
      return method.bind(target);
    },
  });
}
