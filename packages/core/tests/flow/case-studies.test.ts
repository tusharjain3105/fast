// The PRD-149 case studies (an order, a seller verification) and the login and
// onboarding flows of 02-developer-experience.md, written in the API as built and
// driven through testFlow: the real engine and runner, a fake clock, recorded effects.

import type { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";

import { flow, ignore } from "../../src/flow";
import type { AnyFlow, RunRef } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { testFlow } from "../../src/testing";
import type { TestFlow } from "../../src/testing";
import { isAny, isBoolean, isNumber, isString, oneOf, optional, shape } from "./helpers";

const page = { sender: "page" } as const;

beforeEach(() => _resetFlowRegistry());

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`${what} is missing`);
  return value;
}

// ---------------------------------------------------------------------------
// Login and onboarding (02-developer-experience.md)
// ---------------------------------------------------------------------------

interface Account {
  readonly id: string;
  readonly identifier: string;
  readonly password: string;
  readonly prefersOtp: boolean;
}

interface TestSession {
  signIn(accountId: string): Promise<void>;
}

interface LoginWorld {
  readonly accounts: readonly Account[];
  readonly knownDevices: Set<string>;
  readonly signedIn: string[];
  readonly sent: { readonly kind: string; readonly accountId: string; readonly key: string }[];
  readonly session: TestSession;
}

function loginWorld(): LoginWorld {
  const signedIn: string[] = [];
  return {
    accounts: [
      { id: "acc_ada", identifier: "ada@example.com", password: "correct horse", prefersOtp: true },
      { id: "acc_bob", identifier: "bob@example.com", password: "hunter22", prefersOtp: false },
    ],
    knownDevices: new Set(["acc_ada"]),
    signedIn,
    sent: [],
    session: {
      async signIn(accountId) {
        signedIn.push(accountId);
      },
    },
  };
}

type LoginData = {
  accountId?: string;
  method?: "password" | "otp";
  attempts: number;
  newDevice: boolean;
};

const GOOD_CODE = "123456";

function onboardingFlow(world: LoginWorld) {
  const mail =
    (kind: string) =>
    ({ userId }: { userId: string }, { key }: { key: string }): void => {
      world.sent.push({ kind, accountId: userId, key });
    };
  return flow("onboarding", {
    data: shape<{ userId: string }>({ userId: isString }),
    per: "user",
    userKey: "userId",
    effects: { welcome: mail("welcome"), nudge: mail("nudge"), followUp: mail("followUp") },
    initial: "welcome",
    on: { finished: "done" },
    states: {
      welcome: { enter: ({ data, effect }) => effect("welcome", data), after: { "1h": "nudge" } },
      nudge: { enter: ({ data, effect }) => effect("nudge", data), after: { "3d": "followUp" } },
      followUp: { enter: ({ data, effect }) => effect("followUp", data) },
      done: { final: true },
    },
  });
}

function loginFlow(world: LoginWorld, onboarding: AnyFlow) {
  const findAccount = async (identifier: string): Promise<Account | undefined> =>
    world.accounts.find((account) => Object.is(account.identifier, identifier));
  const password = (accountId: string): string =>
    must(
      world.accounts.find((account) => Object.is(account.id, accountId)),
      "account",
    ).password;
  const record =
    (kind: string) =>
    ({ accountId }: { accountId: string }, { key }: { key: string }): void => {
      world.sent.push({ kind, accountId, key });
    };

  return flow("login", {
    data: shape<LoginData>(
      {
        accountId: optional(isString),
        method: optional(oneOf("password", "otp")),
        attempts: isNumber,
        newDevice: isBoolean,
      },
      { attempts: 0, newDevice: false },
    ),
    from: "page",
    per: "visitor",
    idle: "30m",
    initial: "identify",
    effects: {
      sendCode: record("sendCode"),
      lockEmail: record("lockEmail"),
      newDeviceEmail: record("newDeviceEmail"),
    },
    states: {
      identify: {
        on: {
          submit: {
            input: shape<{ identifier: string }>({ identifier: isString }),
            rateLimit: { window: "1m", max: 10 },
            async handle({ input, to, fail }) {
              const account = await findAccount(input.identifier);
              if (account === undefined) {
                return fail({ identifier: "No account with that email, username or phone" });
              }
              const method = account.prefersOtp ? "otp" : "password";
              // A fresh sign-in starts its count again, or a run that was locked once relocks at once.
              return to(method, {
                accountId: account.id,
                method,
                attempts: 0,
                newDevice: !world.knownDevices.has(account.id),
              });
            },
          },
        },
      },
      password: {
        on: {
          submit: {
            input: shape<{ password: string }>({ password: isString }),
            async handle({ input, data, to, fail }) {
              const accountId = must(data.accountId, "accountId");
              if (Object.is(password(accountId), input.password)) {
                return to(data.newDevice ? "otp" : "done");
              }
              const attempts = data.attempts + 1;
              if (attempts >= 5) return to("locked", { attempts });
              return fail({ password: `Wrong password, ${5 - attempts} tries left` }, { attempts });
            },
          },
          useOtp: { handle: ({ to }) => to("otp", { method: "otp" }) },
          back: { handle: ({ to }) => to("identify") },
        },
      },
      otp: {
        enter: ({ data, effect }) =>
          effect("sendCode", { accountId: must(data.accountId, "accountId") }),
        after: { "10m": "identify" },
        on: {
          verify: {
            input: shape<{ code: string }>({
              code: (value) => typeof value === "string" && /^\d{6}$/.test(value),
            }),
            async handle({ input, data, to, fail }) {
              if (Object.is(input.code, GOOD_CODE)) return to("done");
              const attempts = data.attempts + 1;
              if (attempts >= 5) return to("locked", { attempts });
              return fail({ code: "That code is not right" }, { attempts });
            },
          },
          resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
          back: { handle: ({ to }) => to("identify") },
        },
      },
      locked: {
        enter: ({ data, effect }) =>
          effect("lockEmail", { accountId: must(data.accountId, "accountId") }),
        after: { "15m": "identify" },
      },
      done: {
        final: true,
        redirect: "/app",
        async enter({ data, effect, session, start }) {
          const accountId = must(data.accountId, "accountId");
          await (session as TestSession).signIn(accountId);
          if (data.newDevice) {
            world.knownDevices.add(accountId);
            effect("newDeviceEmail", { accountId });
          }
          await start(onboarding, { userId: accountId });
        },
      },
    },
  });
}

describe("case study: login (02)", () => {
  it("locks after five wrong codes and unlocks after 15 minutes", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)), { effects: "record" });
    await t.send("submit", { identifier: "ada@example.com" }, page);
    expect(t.state).toBe("otp");
    expect(t.effects.names()).toEqual(["sendCode"]);

    for (let i = 0; i < 5; i++) await t.send("verify", { code: "000000" }, page);
    expect(t.state).toBe("locked");
    expect(t.effects.names()).toEqual(["sendCode", "lockEmail"]);

    await t.advance("15m");
    expect(t.state).toBe("identify");
  });

  it("a retried submit sends one code", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)), { effects: "record" });
    const first = await t.send(
      "submit",
      { identifier: "ada@example.com" },
      { ...page, eventId: "e1" },
    );
    const retry = await t.send(
      "submit",
      { identifier: "ada@example.com" },
      { ...page, eventId: "e1" },
    );
    expect(retry).toEqual({ ...first, duplicate: true });
    expect(t.effects.names()).toEqual(["sendCode"]);
  });

  it("recorded effects are not called until effects.run(), then with their key", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)));
    await t.send("submit", { identifier: "ada@example.com" }, page);
    expect(world.sent).toEqual([]);
    const [call] = t.effects.calls();
    expect(call).toMatchObject({ flow: "login", name: "sendCode", args: { accountId: "acc_ada" } });
    expect(call?.key).toBe(`run:${t.run.id}:2:sendCode`);
    await t.effects.run("sendCode");
    expect(world.sent).toEqual([{ kind: "sendCode", accountId: "acc_ada", key: call?.key ?? "" }]);
  });

  it("a wrong password: field error and tries left, the password masked in history", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)));
    await t.send("submit", { identifier: "bob@example.com" }, page);
    expect(t.state).toBe("password");
    const wrong = await t.send("submit", { password: "letmein" }, { ...page, eventId: "p1" });
    expect(wrong).toMatchObject({
      applied: true,
      state: "password",
      errors: { password: "Wrong password, 4 tries left" },
    });
    expect(t.data.attempts).toBe(1);
    const stored = t.history.find((entry) => Object.is(entry.eventId, "p1"));
    expect(stored?.input).toEqual({ password: "[masked]" });
    expect(JSON.stringify(t.history)).not.toContain("letmein");
    // The retry is answered from the stored result, which never held the input.
    expect(await t.send("submit", { password: "letmein" }, { ...page, eventId: "p1" })).toEqual({
      ...wrong,
      duplicate: true,
    });
  });

  it("a new device: password, then a code, then signed in, one email, onboarding started", async () => {
    const world = loginWorld();
    const onboarding = onboardingFlow(world);
    const t = testFlow(loginFlow(world, onboarding), { flows: [onboarding] });
    await t.send("submit", { identifier: "bob@example.com" }, page);
    await t.send("submit", { password: "hunter22" }, page);
    expect(t.state).toBe("otp");
    await t.send("verify", { code: GOOD_CODE }, { ...page, session: world.session });
    expect(t.state).toBe("done");
    expect(t.run.endedAt).not.toBeNull();
    expect(world.signedIn).toEqual(["acc_bob"]);
    expect(t.effects.names()).toEqual(["sendCode", "newDeviceEmail", "welcome"]);
    const welcome = t.effects.calls().find((call) => Object.is(call.name, "welcome"));
    expect(welcome).toMatchObject({ flow: "onboarding", args: { userId: "acc_bob" } });
    const verify = t.history.find((entry) => Object.is(entry.name, "verify"));
    expect(verify?.input).toEqual({ code: "[masked]" });

    // The onboarding run lives on by itself: its nudge is due an hour later.
    await t.advance("1h");
    expect(t.effects.names()).toEqual(["sendCode", "newDeviceEmail", "welcome", "nudge"]);
  });

  it("resend: refused inside 30 s, then a fresh code with its own key", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)));
    await t.send("submit", { identifier: "ada@example.com" }, page);
    expect(await t.send("resend", undefined, page)).toMatchObject({
      applied: true,
      state: "otp",
    });
    expect(await t.send("resend", undefined, page)).toMatchObject({
      applied: false,
      reason: "cooldown",
    });
    await t.advance("30s");
    await t.send("resend", undefined, page);
    const keys = t.effects.calls().map((call) => call.key);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
  });

  it("the code expires after 10 minutes; a code typed in time cancels that timer", async () => {
    const world = loginWorld();
    const slow = testFlow(loginFlow(world, onboardingFlow(world)));
    await slow.send("submit", { identifier: "ada@example.com" }, page);
    await slow.advance("10m");
    expect(slow.state).toBe("identify");

    _resetFlowRegistry();
    const quick = testFlow(loginFlow(world, onboardingFlow(world)));
    await quick.send("submit", { identifier: "ada@example.com" }, page);
    await quick.send("verify", { code: GOOD_CODE }, { ...page, session: world.session });
    expect(quick.timers).toEqual([]);
    await quick.advance("10m");
    expect(quick.state).toBe("done");
  });

  it("left for 30 minutes: expired, and the next visit starts a fresh run", async () => {
    const world = loginWorld();
    const t = testFlow(loginFlow(world, onboardingFlow(world)));
    await t.send("submit", { identifier: "bob@example.com" }, page);
    const first = t.run.id;
    await t.advance("30m");
    expect(t.state).toBe("expired");
    await t.send("submit", { identifier: "bob@example.com" }, page);
    expect(t.run.id).not.toBe(first);
    expect(t.state).toBe("password");
  });
});

describe("case study: onboarding emails (02)", () => {
  it("welcome now, a nudge after 1 h, a follow-up 3 days later", async () => {
    const world = loginWorld();
    const t = testFlow(onboardingFlow(world), { data: { userId: "u1" } });
    await t.start();
    expect(t.effects.names()).toEqual(["welcome"]);
    await t.advance("1h");
    expect(t.state).toBe("nudge");
    await t.advance("3d");
    expect(t.state).toBe("followUp");
    expect(t.effects.names()).toEqual(["welcome", "nudge", "followUp"]);
    expect(t.effects.calls().map((call) => call.args)).toEqual([
      { userId: "u1" },
      { userId: "u1" },
      { userId: "u1" },
    ]);
  });

  it("finished early: no more nudges", async () => {
    const world = loginWorld();
    const t = testFlow(onboardingFlow(world), { data: { userId: "u1" } });
    await t.start();
    await t.advance("30m");
    await t.server.send({ user: "u1" }, "finished");
    expect(t.state).toBe("done");
    await t.advance("5d");
    expect(t.effects.names()).toEqual(["welcome"]);
  });

  it("start() twice for one user: one run, one welcome", async () => {
    const world = loginWorld();
    const t = testFlow(onboardingFlow(world), { data: { userId: "u1" } });
    const first = await t.start();
    const second = await t.server.start({ userId: "u1" });
    expect(second.id).toBe(first.id);
    expect(t.effects.names()).toEqual(["welcome"]);
  });

  it("the flow.steps() schedule sends the same emails at the same times", async () => {
    const world = loginWorld();
    const mail =
      (kind: string) =>
      ({ userId }: { userId: string }, { key }: { key: string }): void => {
        world.sent.push({ kind, accountId: userId, key });
      };
    const steps = flow.steps(
      "onboarding",
      {
        data: shape<{ userId: string }>({ userId: isString }),
        per: "user",
        userKey: "userId",
        until: "finished",
        effects: { welcome: mail("welcome"), nudge: mail("nudge"), followUp: mail("followUp") },
      },
      [
        ({ data, effect }) => effect("welcome", data),
        "1h",
        ({ data, effect }) => effect("nudge", data),
        "3d",
        ({ data, effect }) => effect("followUp", data),
      ],
    );
    const t = testFlow(steps, { data: { userId: "u1" }, effects: "run" });
    await t.start();
    await t.advance("1h");
    await t.advance("3d");
    expect(world.sent.map((sent) => sent.kind)).toEqual(["welcome", "nudge", "followUp"]);
    expect(t.state).toBe("step3");
  });
});

// ---------------------------------------------------------------------------
// Case 1: an order, from checkout to the return window
// ---------------------------------------------------------------------------

interface OrderItem {
  readonly sku: string;
  readonly qty: number;
}

type OrderData = {
  orderId: string;
  userId: string;
  items: OrderItem[];
  total: number;
  paymentId?: string;
  tracking?: string;
};

interface OrderWorld {
  readonly mails: string[];
  readonly payments: { readonly orderId: string; readonly amount: number; readonly key: string }[];
  readonly refunds: { readonly paymentId: string; readonly key: string }[];
  /** How many more times the email provider fails before it recovers. */
  mailOutages: number;
}

function orderWorld(): OrderWorld {
  return { mails: [], payments: [], refunds: [], mailOutages: 0 };
}

const HOLDS = "CREATE TABLE IF NOT EXISTS stock_holds (order_id TEXT, sku TEXT, qty INTEGER)";

// App writes that commit with the step (C4), through db.write().
function reserveStock(tx: Database, orderId: string, items: readonly OrderItem[]): void {
  tx.run(HOLDS);
  for (const item of items) {
    tx.run("INSERT INTO stock_holds VALUES (?, ?, ?)", [orderId, item.sku, item.qty]);
  }
}

function releaseStock(tx: Database, orderId: string): void {
  tx.run(HOLDS);
  tx.run("DELETE FROM stock_holds WHERE order_id = ?", [orderId]);
}

function holds(t: TestFlow): { order_id: string; sku: string; qty: number }[] {
  t.database.run(HOLDS);
  return t.database.query("SELECT * FROM stock_holds").all() as {
    order_id: string;
    sku: string;
    qty: number;
  }[];
}

const Paid = shape<{ paymentId: string }>({ paymentId: isString });
const Shipped = shape<{ tracking: string }>({ tracking: isString });
const ReturnReason = shape<{ reason: string }>({ reason: isString });

function orderFlow(world: OrderWorld) {
  const mail =
    (kind: string) =>
    ({ userId }: { userId: string }): void => {
      if (world.mailOutages > 0) {
        world.mailOutages -= 1;
        throw new Error("mail provider is down");
      }
      world.mails.push(`${kind}:${userId}`);
    };

  return flow("order", {
    data: shape<OrderData>({
      orderId: isString,
      userId: isString,
      items: Array.isArray,
      total: isNumber,
      paymentId: optional(isString),
      tracking: optional(isString),
    }),
    per: ({ orderId }: { orderId: string }) => orderId,
    access: ({ data, session }) => Object.is(data.userId, (session as { userId?: string }).userId),
    external: ["paid", "paymentFailed"],
    initial: "checkout",
    view: ({ data }) => ({ total: data.total, tracking: data.tracking }),
    effects: {
      abandonedCheckoutEmail: mail("abandoned"),
      createPayment: (
        { orderId, amount }: { orderId: string; amount: number },
        { key }: { key: string },
      ): void => {
        world.payments.push({ orderId, amount, key });
      },
      cancelledEmail: mail("cancelled"),
      confirmationEmail: mail("confirmed"),
      notifyWarehouse: (_args: { items: OrderItem[] }): void => undefined,
      shippedEmail: mail("shipped"),
      reviewRequest: mail("review"),
      returnLabel: mail("return-label"),
      refund: ({ paymentId }: { paymentId: string }, { key }: { key: string }): void => {
        world.refunds.push({ paymentId, key });
      },
      refundEmail: mail("refunded"),
    },
    states: {
      checkout: {
        after: { "1h": { effect: "abandonedCheckoutEmail" } },
        on: {
          pay: {
            from: "page",
            handle({ data, db, to }) {
              db.write((tx) => reserveStock(tx, data.orderId, data.items));
              return to("paying");
            },
          },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      paying: {
        // The effect key is run:<id>:<step>:createPayment, so a retried "pay" never pays twice.
        enter: ({ data, effect }) =>
          effect("createPayment", { orderId: data.orderId, amount: data.total }),
        after: { "15m": "cancelled" },
        on: {
          paid: {
            input: Paid,
            handle: ({ input, to }) => to("paid", { paymentId: input.paymentId }),
          },
          paymentFailed: { handle: ({ to }) => to("checkout") },
          cancel: { from: "page", handle: ({ to }) => to("cancelled") },
        },
      },
      cancelled: {
        enter({ data, db, effect }) {
          db.write((tx) => releaseStock(tx, data.orderId));
          effect("cancelledEmail", { userId: data.userId });
        },
        on: {
          // The bank confirmed after the 15-minute timer gave up. The money is real: give it back.
          paid: {
            input: Paid,
            handle: ({ input, to }) => to("refunded", { paymentId: input.paymentId }),
          },
          paymentFailed: ignore,
        },
      },
      paid: {
        enter({ data, effect }) {
          effect("confirmationEmail", { userId: data.userId });
          effect("notifyWarehouse", { items: data.items });
        },
        on: {
          packed: { handle: ({ to }) => to("packed") },
          cancel: { from: "page", handle: ({ to }) => to("refunded") },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      packed: {
        on: {
          shipped: {
            input: Shipped,
            handle: ({ input, to }) => to("shipped", { tracking: input.tracking }),
          },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      shipped: {
        enter: ({ data, effect }) => effect("shippedEmail", { userId: data.userId }),
        on: {
          delivered: { handle: ({ to }) => to("delivered") },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      delivered: {
        after: { "3d": { effect: "reviewRequest" }, "7d": "closed" },
        on: {
          requestReturn: { from: "page", input: ReturnReason, handle: ({ to }) => to("returning") },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      returning: {
        enter: ({ data, effect }) => effect("returnLabel", { userId: data.userId }),
        on: {
          received: { handle: ({ to }) => to("refunded") },
          paid: ignore,
          paymentFailed: ignore,
        },
      },
      refunded: {
        final: true,
        enter({ data, db, effect }) {
          db.write((tx) => releaseStock(tx, data.orderId));
          effect("refund", { paymentId: must(data.paymentId, "paymentId") });
          effect("refundEmail", { userId: data.userId });
        },
      },
      closed: { final: true },
    },
  });
}

function sampleOrder(orderId = "o1"): OrderData {
  return { orderId, userId: "u1", items: [{ sku: "mug", qty: 2 }], total: 2400 };
}

const orderKey: RunRef = { orderId: "o1" };

async function toDelivered(t: TestFlow): Promise<void> {
  await t.send("pay", undefined, page);
  await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_paid" });
  await t.send("packed");
  await t.send("shipped", { tracking: "TRK1" });
  await t.send("delivered");
}

describe("case study: order", () => {
  it("a payment that lands after the 15-minute cancel is refunded (O4)", async () => {
    const world = orderWorld();
    const t = testFlow(orderFlow(world), { key: orderKey, data: sampleOrder(), effects: "record" });
    await t.send("pay", undefined, page);
    expect(holds(t)).toEqual([{ order_id: "o1", sku: "mug", qty: 2 }]);
    await t.advance("15m");
    expect(t.state).toBe("cancelled");
    expect(holds(t)).toEqual([]);

    const first = await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_1" });
    const retry = await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_1" });
    expect(t.state).toBe("refunded");
    // The provider's retry arrives after the run ended and still gets the first answer.
    expect(retry).toEqual({ ...first, duplicate: true });
    expect(t.effects.names().filter((name) => Object.is(name, "refund"))).toHaveLength(1);
    expect(holds(t)).toEqual([]);

    const refund = must(
      t.effects.calls().find((call) => Object.is(call.name, "refund")),
      "refund call",
    );
    expect(refund.args).toEqual({ paymentId: "pi_1" });
    await t.effects.run("refund");
    expect(world.refunds).toEqual([{ paymentId: "pi_1", key: refund.key }]);
  });

  it("pay clicked twice: one payment (O1)", async () => {
    const world = orderWorld();
    const t = testFlow(orderFlow(world), { data: sampleOrder(), effects: "run" });
    await t.send("pay", undefined, { ...page, eventId: "click-1" });
    await t.send("pay", undefined, { ...page, eventId: "click-1" });
    expect(world.payments).toEqual([
      { orderId: "o1", amount: 2400, key: `run:${t.run.id}:2:createPayment` },
    ]);
    expect(holds(t)).toHaveLength(1);
  });

  it("the same webhook three times applies once (O3)", async () => {
    const world = orderWorld();
    const t = testFlow(orderFlow(world), { data: sampleOrder() });
    await t.send("pay", undefined, page);
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(
        await t.server.send(orderKey, "paid", { paymentId: "pi_1" }, { eventId: "evt_9" }),
      );
    }
    expect(results.every((result) => result.applied && Object.is(result.state, "paid"))).toBe(true);
    // A webhook handler can tell the provider's resends apart.
    expect(results.map((result) => result.duplicate === true)).toEqual([false, true, true]);
    expect(t.history.filter((entry) => Object.is(entry.name, "paid"))).toHaveLength(1);
    expect(t.effects.names().filter((name) => Object.is(name, "confirmationEmail"))).toHaveLength(
      1,
    );
  });

  it("a provider resend with a new event id is ignored once paid", async () => {
    const t = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await t.send("pay", undefined, page);
    await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_1" });
    expect(await t.send("paid", { paymentId: "pi_1" }, { eventId: "evt_2" })).toMatchObject({
      applied: false,
      reason: "ignored",
      state: "paid",
    });
  });

  it("cancel after the warehouse packed it: refused with the current state (O5)", async () => {
    const t = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await t.send("pay", undefined, page);
    await t.send("paid", { paymentId: "pi_1" });
    await t.send("packed");
    expect(await t.send("cancel", undefined, page)).toMatchObject({
      applied: false,
      reason: "not-allowed",
      state: "packed",
    });
  });

  it("the server was down when the timer was due: it fires late, or not if paid meanwhile (O7)", async () => {
    const late = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await late.send("pay", undefined, page);
    await late.advance("2h");
    expect(late.state).toBe("cancelled");

    _resetFlowRegistry();
    const paid = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await paid.send("pay", undefined, page);
    await paid.send("paid", { paymentId: "pi_1" });
    await paid.advance("2h");
    expect(paid.state).toBe("paid");
  });

  it("a browser cannot send paid (O8)", async () => {
    const t = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await t.send("pay", undefined, page);
    expect(await t.send("paid", { paymentId: "pi_fake" }, page)).toMatchObject({
      applied: false,
      reason: "server-only",
      state: "paying",
    });
  });

  it("an abandoned checkout gets one reminder; paying first cancels it", async () => {
    const idle = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await idle.start();
    await idle.advance("2h");
    expect(idle.state).toBe("checkout");
    expect(idle.effects.calls()).toMatchObject([
      { name: "abandonedCheckoutEmail", args: sampleOrder() },
    ]);

    _resetFlowRegistry();
    const quick = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await quick.send("pay", undefined, page);
    await quick.advance("2h");
    expect(quick.effects.names()).not.toContain("abandonedCheckoutEmail");
  });

  it("a return on day 2: no review request on day 3, no close on day 7 (O11)", async () => {
    const t = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await toDelivered(t);
    await t.advance("2d");
    await t.send("requestReturn", { reason: "too small" }, page);
    expect(t.state).toBe("returning");
    await t.advance("6d");
    expect(t.state).toBe("returning");
    expect(t.effects.names()).not.toContain("reviewRequest");
    await t.send("received");
    expect(t.state).toBe("refunded");
    expect(t.effects.calls().find((call) => Object.is(call.name, "refund"))?.args).toEqual({
      paymentId: "pi_1",
    });
  });

  it("no return: the review request on day 3, closed on day 7", async () => {
    const t = testFlow(orderFlow(orderWorld()), { data: sampleOrder() });
    await toDelivered(t);
    await t.advance("3d");
    expect(t.effects.names()).toContain("reviewRequest");
    expect(t.state).toBe("delivered");
    await t.advance("4d");
    expect(t.state).toBe("closed");
  });

  it("the email provider is down for an hour: the order moves on, emails go out once each, late (O12)", async () => {
    const world = orderWorld();
    world.mailOutages = 6;
    const t = testFlow(orderFlow(world), { data: sampleOrder(), effects: "run" });
    await t.send("pay", undefined, page);
    await t.send("paid", { paymentId: "pi_1" });
    await t.send("packed");
    expect(t.state).toBe("packed");
    expect(world.mails).toEqual([]);
    await t.advance("1h");
    expect(world.mails).toEqual(["confirmed:u1"]);
    const confirmation = (await t.get())?.effects.find((effect) =>
      Object.is(effect.name, "confirmationEmail"),
    );
    expect(confirmation).toMatchObject({ status: "done", attempts: 7 });
  });
});

// ---------------------------------------------------------------------------
// Case 2: verifying a new seller on a marketplace
// ---------------------------------------------------------------------------

type SellerData = {
  userId: string;
  attempt: number;
  business?: { name: string };
  docs?: string[];
  bank?: { iban: string };
  deposits?: number[];
  bankTries: number;
  appeals: number;
  reason?: string;
};

interface SellerWorld {
  readonly mails: string[];
  readonly checks: { readonly reference: string; readonly docs: readonly string[] }[];
  readonly escalations: string[];
  readonly listings: string[];
  readonly cents: number[];
  /** True: the chat service the trust team reads is down. */
  slackDown: boolean;
}

function sellerWorld(): SellerWorld {
  return {
    mails: [],
    checks: [],
    escalations: [],
    listings: [],
    cents: [12, 34],
    slackDown: false,
  };
}

const BusinessDetails = shape<{ name: string }>({ name: isString });
const Docs = shape<{ files: string[] }>({ files: Array.isArray });
const IdvResult = shape<{
  reference: string;
  outcome: "clear" | "review" | "unreadable";
  reason?: string;
}>({
  reference: isString,
  outcome: oneOf("clear", "review", "unreadable"),
  reason: optional(isString),
});
const Reason = shape<{ reason: string }>({ reason: isString });
const BankAccount = shape<{ iban: string }>({ iban: isString });
const Cents = shape<{ first: number; second: number }>({ first: isNumber, second: isNumber });

function sellerFlow(world: SellerWorld) {
  const reference = (data: SellerData): string => `${data.userId}:${data.attempt}`;
  const randomCents = (): number => must(world.cents.shift(), "cents");

  return flow("seller", {
    data: shape<SellerData>(
      {
        userId: isString,
        attempt: isNumber,
        business: optional(isAny),
        docs: optional(Array.isArray),
        bank: optional(isAny),
        deposits: optional(Array.isArray),
        bankTries: isNumber,
        appeals: isNumber,
        reason: optional(isString),
      },
      { attempt: 0, bankTries: 0, appeals: 0 },
    ),
    per: "user",
    userKey: "userId",
    from: "page",
    idle: "14d",
    retain: "90d",
    initial: "details",
    effects: {
      // Effect-only timers call these with the run's data at fire time (D4).
      nudge: (data: SellerData): void => {
        world.mails.push(`nudge:${data.userId}`);
      },
      escalate: (data: SellerData): void => {
        if (world.slackDown) throw new Error("slack is down");
        world.escalations.push(data.userId);
      },
      startCheck: ({ reference: ref, docs }: { reference: string; docs: string[] }): void => {
        world.checks.push({ reference: ref, docs });
      },
      sendDeposits: (_args: { iban: string; amounts: number[] }): void => undefined,
      welcomeSeller: ({ userId }: { userId: string }): void => {
        world.mails.push(`welcome:${userId}`);
      },
    },
    states: {
      details: {
        after: { "1d": { effect: "nudge" }, "3d": { effect: "nudge" } },
        on: {
          submit: {
            input: BusinessDetails,
            handle: ({ input, to }) => to("documents", { business: input }),
          },
        },
      },
      documents: {
        on: {
          upload: { input: Docs, handle: ({ input, to }) => to("checking", { docs: input.files }) },
        },
      },
      checking: {
        enter: ({ data, effect }) =>
          effect("startCheck", { reference: reference(data), docs: data.docs ?? [] }),
        on: {
          // The seller replaces the upload while the vendor is still checking the first one.
          upload: {
            input: Docs,
            handle: ({ input, data, to }) =>
              to("checking", { docs: input.files, attempt: data.attempt + 1 }),
          },
          idvResult: {
            from: "server",
            input: IdvResult,
            handle({ input, data, to, ignore: drop }) {
              // A result for an upload the seller has since replaced: drop it (S3).
              if (!Object.is(input.reference, reference(data))) return drop();
              if (Object.is(input.outcome, "clear")) return to("bank");
              if (Object.is(input.outcome, "review")) return to("review");
              return to("resubmit", { reason: input.reason });
            },
          },
        },
      },
      review: {
        after: { "48h": { effect: "escalate" } },
        on: {
          approve: { from: "server", handle: ({ to }) => to("bank") },
          reject: {
            from: "server",
            input: Reason,
            handle: ({ input, to }) => to("rejected", { reason: input.reason }),
          },
          askAgain: {
            from: "server",
            input: Reason,
            handle: ({ input, to }) => to("resubmit", { reason: input.reason }),
          },
        },
      },
      resubmit: {
        on: {
          upload: {
            input: Docs,
            handle: ({ input, data, to }) =>
              to("checking", { docs: input.files, attempt: data.attempt + 1 }),
          },
        },
      },
      rejected: {
        on: {
          appeal: {
            handle: ({ data, to, fail }) =>
              data.appeals >= 1
                ? fail({ form: "You have already appealed once" })
                : to("review", { appeals: 1 }),
          },
        },
      },
      bank: {
        on: {
          addAccount: {
            input: BankAccount,
            // Random values in a handler are fine: it runs once per event and is never replayed.
            handle: ({ input, to }) =>
              to("deposits", { bank: input, deposits: [randomCents(), randomCents()] }),
          },
          // S11: a rule added later moves every seller waiting here to the new state.
          requireTax: { from: "server", handle: "tax" },
        },
      },
      tax: { on: { addTaxId: { handle: "bank" } } },
      deposits: {
        enter: ({ data, effect }) =>
          effect("sendDeposits", {
            iban: must(data.bank, "bank").iban,
            amounts: must(data.deposits, "deposits"),
          }),
        on: {
          confirm: {
            input: Cents,
            handle({ input, data, to, fail }) {
              const [first, second] = must(data.deposits, "deposits");
              if (Object.is(input.first, first) && Object.is(input.second, second)) {
                return to("approved");
              }
              const bankTries = data.bankTries + 1;
              if (bankTries >= 3) return to("support", { bankTries });
              return fail(
                { first: `Those amounts do not match, ${3 - bankTries} tries left` },
                { bankTries },
              );
            },
          },
        },
      },
      support: {},
      approved: {
        final: true,
        enter({ data, db, effect }) {
          db.write(() => {
            world.listings.push(data.userId);
          });
          effect("welcomeSeller", { userId: data.userId });
        },
      },
    },
  });
}

async function toChecking(t: TestFlow): Promise<void> {
  await t.send("submit", { name: "Ada's Shop" }, page);
  await t.send("upload", { files: ["id.jpg"] }, page);
}

async function toBank(t: TestFlow): Promise<void> {
  await toChecking(t);
  await t.send("idvResult", { reference: `${String(t.data.userId)}:0`, outcome: "clear" });
}

describe("case study: seller verification", () => {
  it("reminders on day 1 and day 3 only while stuck on details (S1)", async () => {
    const world = sellerWorld();
    const stuck = testFlow(sellerFlow(world), { data: { userId: "u1" } });
    await stuck.start();
    await stuck.advance("5d");
    expect(stuck.effects.names()).toEqual(["nudge", "nudge"]);
    expect(stuck.state).toBe("details");

    _resetFlowRegistry();
    const quick = testFlow(sellerFlow(world), { data: { userId: "u2" } });
    await quick.start();
    await quick.advance("12h");
    await quick.send("submit", { name: "Quick Shop" }, page);
    await quick.advance("5d");
    expect(quick.effects.names()).toEqual([]);
  });

  it("the vendor's answer for a replaced upload is ignored (S3)", async () => {
    const world = sellerWorld();
    const t = testFlow(sellerFlow(world), { data: { userId: "u1" } });
    await toChecking(t);
    await t.send("upload", { files: ["id-clearer.jpg"] }, page);
    expect(t.effects.calls().map((call) => call.args)).toEqual([
      { reference: "u1:0", docs: ["id.jpg"] },
      { reference: "u1:1", docs: ["id-clearer.jpg"] },
    ]);
    expect(await t.send("idvResult", { reference: "u1:0", outcome: "clear" })).toMatchObject({
      applied: false,
      reason: "ignored",
      state: "checking",
    });
    await t.send("idvResult", { reference: "u1:1", outcome: "review" });
    expect(t.state).toBe("review");
  });

  it("the vendor's events are server-only", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toChecking(t);
    expect(await t.send("idvResult", { reference: "u1:0", outcome: "clear" }, page)).toMatchObject({
      applied: false,
      reason: "server-only",
    });
  });

  it("two reviewers click at once: one verdict applies, the other sees where it went (S4)", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toChecking(t);
    await t.send("idvResult", { reference: "u1:0", outcome: "review" });
    const [approve, reject] = await Promise.all([
      t.server.send(t.key, "approve", undefined, { actor: "reviewer-1" }),
      t.server.send(t.key, "reject", { reason: "blurry" }, { actor: "reviewer-2" }),
    ]);
    const outcomes = [approve, reject];
    expect(outcomes.filter((result) => result.applied)).toHaveLength(1);
    const loser = must(
      outcomes.find((result) => !result.applied),
      "refused verdict",
    );
    expect(loser).toMatchObject({ reason: "not-allowed", state: t.state });
    expect(["bank", "rejected"]).toContain(t.state);
    const verdict = t.history.find((entry) => ["approve", "reject"].includes(entry.name));
    expect(verdict?.actor).toMatch(/^reviewer-/);
  });

  it("nobody reviews for 48 hours: one escalation, the case stays queued (S5)", async () => {
    const world = sellerWorld();
    const t = testFlow(sellerFlow(world), { data: { userId: "u1" }, effects: "run" });
    await toChecking(t);
    await t.send("idvResult", { reference: "u1:0", outcome: "review" });
    await t.advance("47h");
    expect(world.escalations).toEqual([]);
    await t.advance("1h");
    expect(world.escalations).toEqual(["u1"]);
    await t.advance("4d");
    expect(world.escalations).toEqual(["u1"]);
    expect(t.state).toBe("review");
  });

  it("the escalation channel is down: retried for 24 hours, then failed; the run is not blocked (S8)", async () => {
    const world = sellerWorld();
    world.slackDown = true;
    const t = testFlow(sellerFlow(world), { data: { userId: "u1" }, effects: "run" });
    await toChecking(t);
    await t.send("idvResult", { reference: "u1:0", outcome: "review" });
    await t.advance("48h");
    await t.advance("26h");
    const escalate = (await t.get())?.effects.find((effect) => Object.is(effect.name, "escalate"));
    expect(escalate).toMatchObject({ status: "failed", lastError: "slack is down" });
    expect(await t.server.send(t.key, "approve")).toMatchObject({ applied: true, state: "bank" });
  });

  it("the reviewers' queue: oldest first (S6)", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    for (const userId of ["u1", "u2", "u3"]) {
      const key = { user: userId };
      await t.server.start({ userId });
      await t.server.send(key, "submit", { name: "Shop" }, page);
      await t.server.send(key, "upload", { files: ["id.jpg"] }, page);
      await t.advance("1m");
    }
    for (const userId of ["u3", "u1"]) {
      await t.server.send({ user: userId }, "idvResult", {
        reference: `${userId}:0`,
        outcome: "review",
      });
    }
    const queue = await t.server.list({ state: "review", order: "oldest", limit: 50 });
    expect(queue.map((run) => run.key)).toEqual(["u1", "u3"]);
  });

  it("three wrong deposit amounts: moved to support, the amounts never in a result (S7)", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toBank(t);
    await t.send("addAccount", { iban: "DE00 1234" }, page);
    expect(t.data.deposits).toEqual([12, 34]);
    const results = [];
    for (let i = 0; i < 3; i++)
      results.push(await t.send("confirm", { first: 1, second: 2 }, page));
    expect(results[0]).toMatchObject({
      errors: { first: "Those amounts do not match, 2 tries left" },
    });
    expect(t.state).toBe("support");
    for (const result of results) {
      expect(JSON.stringify(result)).not.toContain("12");
      expect(JSON.stringify(result)).not.toContain("34");
    }
  });

  it("approved: listings enabled with the step, one welcome", async () => {
    const world = sellerWorld();
    const t = testFlow(sellerFlow(world), { data: { userId: "u1" }, effects: "run" });
    await toBank(t);
    await t.send("addAccount", { iban: "DE00 1234" }, page);
    await t.send("confirm", { first: 12, second: 34 }, page);
    expect(t.state).toBe("approved");
    expect(world.listings).toEqual(["u1"]);
    expect(world.mails).toEqual(["welcome:u1"]);
  });

  it("one appeal only", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toChecking(t);
    await t.send("idvResult", { reference: "u1:0", outcome: "review" });
    await t.server.send(t.key, "reject", { reason: "mismatch" });
    await t.send("appeal", undefined, page);
    expect(t.state).toBe("review");
    await t.server.send(t.key, "reject", { reason: "still a mismatch" });
    expect(await t.send("appeal", undefined, page)).toMatchObject({
      applied: true,
      state: "rejected",
      errors: { form: "You have already appealed once" },
    });
  });

  it("a seller asks for their data to be deleted mid-verification (S10)", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toChecking(t);
    const id = t.run.id;
    const [stub] = await t.server.erase(t.key);
    expect(stub).toMatchObject({ erased: true, id, flow: "seller" });
    expect(await t.server.get({ id })).toEqual(must(stub, "stub"));
    expect(await t.server.get(t.key)).toBeNull();
    expect(t.history).toEqual([]);
    expect(t.timers).toEqual([]);
  });

  it("a new rule moves everyone waiting on bank details to a new state (S11)", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toBank(t);
    for (const run of await t.server.list({ state: "bank" })) {
      await t.server.send({ id: run.id }, "requireTax");
    }
    expect(t.state).toBe("tax");
  });

  it("untouched for 14 days: expired, the reminders stop", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await t.start();
    await t.advance("14d");
    expect(t.state).toBe("expired");
    expect(t.effects.names()).toEqual(["nudge", "nudge"]);
    expect(t.timers).toEqual([]);
  });

  it("retain 90d: history kept for 90 days after the run ends, then only a stub", async () => {
    const t = testFlow(sellerFlow(sellerWorld()), { data: { userId: "u1" } });
    await toBank(t);
    await t.send("addAccount", { iban: "DE00 1234" }, page);
    await t.send("confirm", { first: 12, second: 34 }, page);
    const id = t.run.id;
    await t.advance("89d");
    const kept = await t.server.get({ id });
    expect(kept).toMatchObject({ erased: false, state: "approved" });
    expect(kept !== null && !kept.erased ? kept.history.length : 0).toBeGreaterThan(0);
    await t.advance("2d");
    expect(await t.server.get({ id })).toEqual({
      erased: true,
      id,
      flow: "seller",
      erasedAt: t.now,
    });
    expect(t.history).toEqual([]);
  });
});
