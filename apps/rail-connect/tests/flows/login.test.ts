import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { withRequestContext } from "@fast/core/server";
import { testFlow } from "@fast/core/testing";

import { login } from "../../flows/login.flow";
import { createAccount, findAccount } from "../../server/auth/accounts.server";
import { signInCode } from "../../server/auth/codes.server";

// Signing in sets a cookie on the response, so a step that signs in needs a request around it.
function inRequest(fn: () => Promise<void>): () => Promise<void> {
  return () => withRequestContext(new Request("http://localhost/login"), fn);
}

function codeFrom(t: ReturnType<typeof testFlow>): string {
  return signInCode(String((t.data as { codeNonce?: string }).codeNonce));
}

describe("login flow: sign up", () => {
  it(
    "an unknown mobile creates an account, verified by an SMS code",
    inRequest(async () => {
      const t = testFlow(login);
      await t.send("submit", { identifier: "98100 00001" });
      expect(t.state).toBe("create");
      await t.send("submit", { name: "Kiran", password: "secret12" });
      expect(t.state).toBe("otp");
      expect(t.effects.names()).toContain("sendCode");
      await t.send("verify", { code: codeFrom(t) });
      expect(t.state).toBe("done");
    }),
  );

  it(
    "an unknown email is refused with advice to use a mobile number",
    inRequest(async () => {
      const t = testFlow(login);
      const result = await t.send("submit", { identifier: "nobody@example.com" });
      expect(t.state).toBe("identify");
      expect(result.errors?.identifier).toMatch(/mobile/i);
    }),
  );

  it(
    "an input that is neither is refused",
    inRequest(async () => {
      const t = testFlow(login);
      const result = await t.send("submit", { identifier: "12345" });
      expect(result.errors?.identifier).toBeDefined();
    }),
  );
});

describe("login flow: the number is proved before the account exists", () => {
  it(
    "an abandoned sign-up leaves no account, so the number's owner can still sign up",
    inRequest(async () => {
      const squatter = testFlow(login);
      await squatter.send("submit", { identifier: "9810000099" });
      await squatter.send("submit", { name: "Squatter", password: "attacker1" });
      expect(squatter.state).toBe("otp");
      expect(findAccount("9810000099")).toBeNull();

      const owner = testFlow(login, { key: { visitor: "owner" } });
      await owner.send("submit", { identifier: "9810000099" });
      expect(owner.state).toBe("create");
      await owner.send("submit", { name: "Real Owner", password: "owner-pass" });
      await owner.send("verify", { code: codeFrom(owner) });
      expect(owner.state).toBe("done");
      expect(findAccount("9810000099")?.name).toBe("Real Owner");
    }),
  );
});

describe("login flow: sign in", () => {
  it(
    "a known mobile signs in with its password",
    inRequest(async () => {
      await createAccount({ mobile: "9810000002", name: "P", password: "right-pass" });
      const t = testFlow(login);
      await t.send("submit", { identifier: "9810000002" });
      expect(t.state).toBe("password");
      await t.send("submit", { password: "right-pass" });
      expect(t.state).toBe("done");
    }),
  );

  it(
    "5 wrong passwords lock sign-in for 15 minutes",
    inRequest(async () => {
      await createAccount({ mobile: "9810000003", name: "Q", password: "right-pass" });
      const t = testFlow(login);
      await t.send("submit", { identifier: "9810000003" });
      for (let i = 0; i < 5; i++) await t.send("submit", { password: "wrong" });
      expect(t.state).toBe("locked");
      await t.advance("15m");
      expect(t.state).toBe("identify");
    }),
  );

  it(
    "a code sign-in sends one SMS per entry; a second resend inside 30s is refused",
    inRequest(async () => {
      await createAccount({ mobile: "9810000004", name: "R", password: "right-pass" });
      const t = testFlow(login);
      await t.send("submit", { identifier: "9810000004" });
      await t.send("useOtp");
      expect(t.state).toBe("otp");
      expect(t.effects.calls().filter((call) => call.name === "sendCode")).toHaveLength(1);
      // Fast's cooldown counts from the event's last apply: the first resend goes through.
      expect((await t.send("resend")).applied).toBe(true);
      expect((await t.send("resend")).applied).toBe(false);
      expect(t.effects.calls().filter((call) => call.name === "sendCode")).toHaveLength(2);
      await t.send("verify", { code: codeFrom(t) });
      expect(t.state).toBe("done");
    }),
  );

  it(
    "an unused code expires after 10 minutes",
    inRequest(async () => {
      await createAccount({ mobile: "9810000005", name: "S", password: "right-pass" });
      const t = testFlow(login);
      await t.send("submit", { identifier: "9810000005" });
      await t.send("useOtp");
      await t.advance("10m");
      expect(t.state).toBe("identify");
    }),
  );
});
