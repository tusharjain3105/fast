// Limits per identifier, over a sliding 15 minutes, for flows/login.flow.ts (ported from the blog
// starter, keyed by identifier: a normalised mobile or email). A new run or a
// cleared cookie starts the flow afresh, so the counts live in the database, not the run.
import type { Database } from "bun:sqlite";

export const LIMIT_WINDOW_MS = 15 * 60_000;
/** Wrong passwords and codes together that lock sign-in for the identifier. */
export const MAX_FAILURES = 5;
/** Sign-in codes sent to one identifier. */
export const MAX_CODES = 5;
/** A try still pending after this was left by a crash mid-check, and stops counting. */
export const PENDING_TTL_MS = 30_000;

type LimitKind = "failure" | "code";

export interface ClaimedTry {
  readonly row: number;
  readonly identifier: string;
}

export type TryClaim =
  | ({ readonly kind: "claimed" } & ClaimedTry)
  | { readonly kind: "locked" }
  | { readonly kind: "busy" };

export interface SignInLimits {
  isLocked(identifier: string): boolean;
  /**
   * Claims a try before the password or code is checked: a pending failure, settled when
   * wrong and dropped when right. `busy` while 5 tries for the identifier are being checked,
   * `locked` once 5 have failed.
   */
  claimTry(identifier: string): TryClaim;
  /** Runs the check; a check that throws settles the try as a failure, then rethrows. */
  checkTry<T>(tried: ClaimedTry, check: () => T | Promise<T>): Promise<T>;
  /** A right answer: its try was no failure. */
  releaseTry(tried: ClaimedTry): void;
  /** A wrong answer: returns the identifier's failures in the window, this one included. */
  failTry(tried: ClaimedTry): number;
  clearFailures(identifier: string): void;
  /** Claims one code for the identifier; false when it already had its 5. */
  claimCode(identifier: string): boolean;
}

const MAX: Record<LimitKind, number> = { failure: MAX_FAILURES, code: MAX_CODES };

export function signInLimits(database: Database, now: () => number = Date.now): SignInLimits {
  function settledFailures(identifier: string): number {
    const { n } = database
      .query(
        "SELECT count(*) AS n FROM sign_in_events WHERE identifier = ? AND kind = 'failure' AND pending = 0 AND at > ?",
      )
      .get(identifier, now() - LIMIT_WINDOW_MS) as { n: number };
    return n;
  }

  // Check and insert in one immediate transaction, before any await: parallel requests for
  // one identifier (in this process or another) can never all read the same count and go on.
  const claimRow = database.transaction((identifier: string, kind: LimitKind, at: number) => {
    // Expired rows of every identifier go here, so the table stays small without a job.
    database.run("DELETE FROM sign_in_events WHERE at <= ?", [at - LIMIT_WINDOW_MS]);
    const { n } = database
      .query(
        "SELECT count(*) AS n FROM sign_in_events WHERE identifier = ? AND kind = ? AND (pending = 0 OR at > ?)",
      )
      .get(identifier, kind, at - PENDING_TTL_MS) as { n: number };
    if (n >= MAX[kind]) return null;
    const inserted = database.run(
      "INSERT INTO sign_in_events (identifier, kind, at, pending) VALUES (?, ?, ?, ?)",
      [identifier, kind, at, kind === "failure" ? 1 : 0],
    );
    return Number(inserted.lastInsertRowid);
  });

  const settleRow = database.transaction((tried: ClaimedTry) => {
    database.run("UPDATE sign_in_events SET pending = 0 WHERE rowid = ?", [tried.row]);
    return settledFailures(tried.identifier);
  });

  function isLocked(identifier: string): boolean {
    return settledFailures(identifier) >= MAX_FAILURES;
  }

  function failTry(tried: ClaimedTry): number {
    return settleRow.immediate(tried);
  }

  return {
    isLocked,
    claimTry(identifier) {
      const row = claimRow.immediate(identifier, "failure", now());
      if (row !== null) return { kind: "claimed", row, identifier };
      return isLocked(identifier) ? { kind: "locked" } : { kind: "busy" };
    },
    async checkTry(tried, check) {
      try {
        return await check();
      } catch (error) {
        failTry(tried);
        throw error;
      }
    },
    releaseTry(tried) {
      database.run("DELETE FROM sign_in_events WHERE rowid = ?", [tried.row]);
    },
    failTry,
    clearFailures(identifier) {
      database.run("DELETE FROM sign_in_events WHERE identifier = ? AND kind = 'failure'", [
        identifier,
      ]);
    },
    claimCode(identifier) {
      return claimRow.immediate(identifier, "code", now()) !== null;
    },
  };
}
