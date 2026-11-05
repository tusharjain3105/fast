import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  MAX_FAILURES,
  PENDING_TTL_MS,
  type SignInLimits,
  signInLimits,
} from "../../../apps/starters/blog/lib/sign-in-limits";

const MIGRATION = join(
  import.meta.dir,
  "../../../apps/starters/blog/db/migrations/0004_sign_in_limits.sql",
);

describe("blog starter - sign-in limits per address", () => {
  let database: Database;
  let clock: number;
  let limits: SignInLimits;

  beforeEach(() => {
    database = new Database(":memory:");
    database.exec(readFileSync(MIGRATION, "utf8"));
    clock = 1_000_000;
    limits = signInLimits(database, () => clock);
  });

  function claimed(email: string): { readonly row: number; readonly email: string } {
    const tried = limits.claimTry(email);
    if (tried.kind !== "claimed") throw new Error(`expected a claim, got ${tried.kind}`);
    return tried;
  }

  it("five tries in flight make a sixth busy; five failed ones lock", () => {
    const tries = Array.from({ length: MAX_FAILURES }, () => claimed("a@x.dev"));
    expect(limits.claimTry("a@x.dev").kind).toBe("busy");
    for (const tried of tries) limits.failTry(tried);
    expect(limits.claimTry("a@x.dev").kind).toBe("locked");
    expect(limits.isLocked("a@x.dev")).toBe(true);
  });

  it("a pending try older than 30 s no longer counts, so a crash mid-check frees the address", () => {
    for (let index = 0; index < MAX_FAILURES; index++) claimed("b@x.dev");
    expect(limits.claimTry("b@x.dev").kind).toBe("busy");
    clock += PENDING_TTL_MS + 1;
    expect(limits.claimTry("b@x.dev").kind).toBe("claimed");
    expect(limits.isLocked("b@x.dev")).toBe(false);
  });

  it("a check that throws settles its try as a failure and rethrows", async () => {
    const tried = claimed("c@x.dev");
    await expect(
      limits.checkTry(tried, async () => {
        throw new Error("database down");
      }),
    ).rejects.toThrow("database down");
    const settled = database
      .query("SELECT pending FROM sign_in_events WHERE email = 'c@x.dev'")
      .all() as { pending: number }[];
    expect(settled).toEqual([{ pending: 0 }]);
  });

  it("a check that answers leaves the try for the caller to release or fail", async () => {
    const tried = claimed("d@x.dev");
    expect(await limits.checkTry(tried, () => true)).toBe(true);
    limits.releaseTry(tried);
    expect(database.query("SELECT count(*) AS n FROM sign_in_events").get()).toEqual({ n: 0 });
  });

  it("rows older than the window are pruned for every address on the next claim", () => {
    claimed("old@x.dev");
    expect(limits.claimCode("old@x.dev")).toBe(true);
    clock += 15 * 60_000 + 1;
    expect(limits.claimCode("new@x.dev")).toBe(true);
    expect(
      database.query("SELECT DISTINCT email FROM sign_in_events").all() as { email: string }[],
    ).toEqual([{ email: "new@x.dev" }]);
  });
});
