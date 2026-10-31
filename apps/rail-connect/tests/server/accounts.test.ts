import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { notify } from "../../server/adapters/notify/index.server";
import {
  accountById,
  checkPassword,
  createAccount,
  findAccount,
  normaliseMobile,
} from "../../server/auth/accounts.server";
import { signInLimits } from "../../server/auth/limits.server";
import { db } from "../helpers/db";

describe("normaliseMobile()", () => {
  it("accepts the common Indian ways of writing a mobile number", () => {
    expect(normaliseMobile("98765 43210")).toBe("+919876543210");
    expect(normaliseMobile("+91-9876543210")).toBe("+919876543210");
    expect(normaliseMobile("09876543210")).toBe("+919876543210");
    expect(normaliseMobile("919876543210")).toBe("+919876543210");
  });

  it("refuses what is not a mobile number", () => {
    expect(normaliseMobile("12345")).toBeNull();
    expect(normaliseMobile("5876543210")).toBeNull();
    expect(normaliseMobile("abc")).toBeNull();
  });
});

describe("accounts", () => {
  it("creates an account and finds it by mobile or email", async () => {
    const account = await createAccount({
      mobile: "9811111111",
      name: "Asha",
      email: "Asha@Example.com",
      password: "secret12",
    });
    expect(account?.mobile).toBe("+919811111111");
    expect(account?.role).toBe("passenger");
    expect(findAccount("98111 11111")?.id).toBe(account?.id);
    expect(findAccount("asha@example.com")?.id).toBe(account?.id);
    expect(findAccount("9800000000")).toBeNull();
    expect(accountById(account?.id ?? 0)?.name).toBe("Asha");
  });

  it("refuses a second account on the same mobile", async () => {
    await createAccount({ mobile: "9822222222", name: "B", password: "secret12" });
    expect(
      await createAccount({ mobile: "+91 98222 22222", name: "C", password: "secret12" }),
    ).toBeNull();
  });

  it("checks passwords against the hash", async () => {
    const account = await createAccount({ mobile: "9833333333", name: "D", password: "right-one" });
    expect(await checkPassword(account?.id ?? 0, "right-one")).toBe(true);
    expect(await checkPassword(account?.id ?? 0, "wrong")).toBe(false);
  });
});

describe("signInLimits()", () => {
  it("locks an identifier after 5 failures in 15 minutes, then unlocks", () => {
    let now = 1_000_000;
    const limits = signInLimits(db._db, () => now);
    for (let i = 0; i < 5; i++) {
      const tried = limits.claimTry("+919844444444");
      expect(tried.kind).toBe("claimed");
      if (tried.kind === "claimed") limits.failTry(tried);
    }
    expect(limits.isLocked("+919844444444")).toBe(true);
    expect(limits.claimTry("+919844444444").kind).toBe("locked");
    now += 15 * 60_000 + 1;
    expect(limits.isLocked("+919844444444")).toBe(false);
  });

  it("allows 5 codes per identifier per window", () => {
    const limits = signInLimits(db._db, () => 2_000_000);
    const claims = Array.from({ length: 6 }, () => limits.claimCode("+919855555555"));
    expect(claims).toEqual([true, true, true, true, true, false]);
  });
});

describe("notify outbox", () => {
  it("writes one row per key, however often an effect retries", async () => {
    await notify.sms("+919866666666", "Your code is 123456", { key: "run:abc:1:sendCode" });
    await notify.sms("+919866666666", "Your code is 123456", { key: "run:abc:1:sendCode" });
    const rows = db._db
      .query("SELECT channel, recipient, body FROM outbox WHERE recipient = ?")
      .all("+919866666666");
    expect(rows).toEqual([
      { channel: "sms", recipient: "+919866666666", body: "Your code is 123456" },
    ]);
  });
});
