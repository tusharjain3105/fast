// Calls the app's server functions the way the browser does: through the rpc endpoint, the
// app's middleware and a signed session cookie. Flow runs those calls start are kept in the
// test database, never in a file under the working directory.
import { join } from "node:path";

import { _setFlowEngine, createFlowEngine, createSqliteFlowStore } from "@fast/core/flow";
import { createRpcTester, type RpcTestResult } from "@fast/core/testing";

import { _sessionCookie } from "../../server/auth/session.server";
import { db } from "./db";

_setFlowEngine(createFlowEngine({ store: createSqliteFlowStore(db._db, { ownsDatabase: false }) }));

const tester = createRpcTester({ root: join(import.meta.dir, "..", "..") });

let nextMobile = 7_000_000_000;

/** A user row of the given role; the password is never checked here. */
export function user(role: "passenger" | "operator" | "admin", zone: string | null = null): number {
  nextMobile++;
  const row = db._db
    .query(
      `INSERT INTO users (mobile, name, password_hash, role, zone, created_at)
       VALUES (?, ?, 'x', ?, ?, '2026-10-31') RETURNING id`,
    )
    .get(`+91${nextMobile}`, `${role} ${nextMobile}`, role, zone) as { id: number };
  return row.id;
}

/** Calls `module`'s rpc `name` as `userId` (or nobody). */
export async function call<T = unknown>(
  module: string,
  name: string,
  args: unknown[],
  options: { as?: number; rollback?: boolean } = {},
): Promise<RpcTestResult<T>> {
  const cookie = options.as === undefined ? undefined : await _sessionCookie(options.as);
  return tester.call<T>(module, name, args, {
    cookie,
    rollback: options.rollback === true ? db : undefined,
  });
}

/** A paid, confirmed booking row for `userId` on 12951 (WR), without the booking flow. */
export function bookingOf(userId: number, pnr: string): string {
  db._db.run(
    `INSERT INTO bookings (pnr, user_id, train, run_date, journey_date, from_code, to_code, from_seq, to_seq, cls, quota, fare_paise, status, created_at)
     VALUES (?, ?, '12951', '2027-06-01', '2027-06-01', 'BCT', 'NDLS', 0, 5, '3A', 'GN', 100000, 'CONFIRMED', 0)`,
    [pnr, userId],
  );
  return pnr;
}
