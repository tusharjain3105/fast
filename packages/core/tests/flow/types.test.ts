// The API as written in the PRD type-checks: `bun run check` runs tsc over this file.
import { beforeEach, describe, expect, it } from "bun:test";

import { flow, ignore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { objectSchema } from "./helpers";

beforeEach(() => _resetFlowRegistry());

describe("flow(): types", () => {
  it("infers state names, data and event input from the options", () => {
    const login = flow("login", {
      data: objectSchema<{ accountId?: string; attempts: number }>({ defaults: { attempts: 0 } }),
      from: "page",
      idle: "30m",
      initial: "identify",
      effects: {
        "send-code": ({ accountId }: { accountId: string }, { key, run, attempt }) => [
          accountId,
          key,
          run.flow,
          attempt,
        ],
        notify: () => undefined,
      },
      states: {
        identify: {
          on: {
            submit: {
              input: objectSchema<{ identifier: string }>({ required: ["identifier"] }),
              rateLimit: { window: "1m", max: 10 },
              async handle({ input, to, fail }) {
                const identifier: string = input.identifier;
                if (identifier.length < 3) return fail({ identifier: "Too short" });
                return to("otp", { accountId: identifier });
              },
            },
          },
        },
        otp: {
          enter: ({ data, effect }) => effect("send-code", { accountId: data.accountId ?? "" }),
          after: { "10m": "identify" },
          on: {
            verify: {
              handle: ({ data, to, fail }) =>
                data.attempts >= 5 ? to("locked") : fail({ code: "Wrong" }, { attempts: 1 }),
            },
            resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
            back: "identify",
            stray: ignore,
          },
        },
        locked: { after: { "15m": "identify", "1h": { effect: "notify" } } },
        done: { final: true, redirect: "/app", title: "Signed in" },
      },
    });
    const initial: "identify" | "otp" | "locked" | "done" = login.initial;
    expect(initial).toBe("identify");
  });

  it("rejects unknown state names at compile time", () => {
    expect(() =>
      flow("typo", {
        // @ts-expect-error: "nope" is not a state
        initial: "nope",
        states: { a: { on: { go: "a" } } },
      }),
    ).toThrow();
  });

  it("fail() keys come from the event's input fields; patches from the flow's data", () => {
    const keyed = flow("keyed", {
      data: objectSchema<{ email?: string; attempts: number }>({ defaults: { attempts: 0 } }),
      initial: "welcome",
      states: {
        welcome: {
          on: {
            submit: {
              input: objectSchema<{ email: string; password: string }>({ required: ["email"] }),
              handle: ({ input, to, fail }) => {
                if (input.password.length === 0) return fail({ password: "Required" });
                if (input.email.length === 0) {
                  // @ts-expect-error: message is not a field of submit's input
                  return fail({ message: "User does not exist" });
                }
                if (input.email.length === 1) {
                  // @ts-expect-error: attempts is a number in the data
                  return fail({ email: "Taken" }, { attempts: "1" });
                }
                if (input.email.length === 2) {
                  // @ts-expect-error: nope is not a data field
                  return fail({ email: "Taken" }, { nope: 1 });
                }
                if (input.email.length === 3) {
                  // @ts-expect-error: email is a string in the data
                  return to("done", { email: 1 });
                }
                return fail({ email: "Taken" }, { email: input.email, attempts: 1 });
              },
            },
            // No input schema: any key, as before.
            loose: { handle: ({ fail }) => fail({ anything: "goes" }) },
          },
        },
        done: { final: true },
      },
    });
    expect(keyed.initial).toBe("welcome");
  });

  it("a flow with one state and inline handlers infers its state names", () => {
    const single = flow("single", {
      initial: "only",
      effects: { ping: () => "pong" },
      states: {
        only: {
          enter: ({ db, effect }) => {
            db.write((tx) => tx.exec("SELECT 1"));
            effect("ping");
          },
          on: {
            again: { handle: ({ to }) => to("only") },
            // @ts-expect-error: "elsewhere" is not a state
            stray: { handle: ({ to }) => to("elsewhere") },
          },
        },
      },
    });
    const initial: "only" = single.initial;
    expect(initial).toBe("only");
  });

  it("a flow whose every state has inline functions infers its state names", () => {
    const busy = flow("busy", {
      initial: "a",
      effects: { arrived: (at: number) => at },
      states: {
        a: { on: { go: { handle: ({ to }) => to("b") } } },
        b: { enter: ({ effect }) => effect("arrived", 1) },
      },
    });
    const initial: "a" | "b" = busy.initial;
    expect(initial).toBe("a");
  });

  it("effect(): names come from effects and args from each function", () => {
    const mail = flow("mail", {
      initial: "a",
      effects: {
        welcome: ({ userId }: { userId: string }) => userId,
        ping: (_args?: { loud: boolean }) => undefined,
      },
      states: {
        a: {
          enter: ({ effect }) => {
            effect("welcome", { userId: "u1" });
            effect("ping");
            effect("ping", { loud: true });
            // @ts-expect-error: "nope" is not a declared effect
            effect("nope", {});
            // @ts-expect-error: welcome's args need userId
            effect("welcome", { user: "u1" });
            // @ts-expect-error: welcome's args are required
            effect("welcome");
          },
          after: { "1h": { effect: "welcome" } },
        },
      },
    });
    expect(mail.name).toBe("mail");
  });

  it("an effect-only timer next to a transition keeps the effects' context typed", () => {
    const timed = flow("timed", {
      initial: "a",
      effects: { remind: (_args: { id: string }, { key }) => key },
      states: { a: { after: { "1h": "b", "2h": { effect: "remind" } } }, b: {} },
    });
    expect(timed.name).toBe("timed");
  });

  it("a flow without effects accepts no effect name", () => {
    const quiet = flow("quiet", {
      initial: "a",
      states: {
        a: {
          // @ts-expect-error: no effects are declared
          enter: ({ effect }) => effect("anything", {}),
        },
      },
    });
    expect(quiet.name).toBe("quiet");
  });

  it("flow.steps() takes effects too", () => {
    const onboarding = flow.steps(
      "onboarding",
      {
        per: "user",
        until: "finished",
        effects: { welcome: ({ userId }: { userId: string }) => userId },
      },
      [({ effect }) => effect("welcome", { userId: "u1" }), "1h"],
    );
    expect(onboarding.name).toBe("onboarding");
  });

  it("per function keys and flow-level events", () => {
    const order = flow("order", {
      per: ({ orderId }: { orderId: string }) => orderId,
      external: ["paid"],
      on: { cancel: "closed" },
      initial: "checkout",
      states: { checkout: { on: { paid: ignore } }, closed: { final: true } },
    });
    expect(order.name).toBe("order");
  });

  it("userKey names a field of data; the server API is typed from the flow", async () => {
    const onboarding = flow("onboarding", {
      data: objectSchema<{ userId: string; plan?: string }>({ required: ["userId"] }),
      per: "user",
      userKey: "userId",
      initial: "welcome",
      states: { welcome: { on: { finished: "done" } }, done: { final: true } },
    });
    flow("typo", {
      data: objectSchema<{ userId: string }>({ required: ["userId"] }),
      per: "user",
      // @ts-expect-error userKey must be a key of the data
      userKey: "userid",
      initial: "a",
      states: { a: {} },
    });
    const send: (
      ref: object,
      event: string,
    ) => Promise<{ applied: boolean; runId: string | null }> = onboarding.send;
    const get = async (): Promise<string | undefined> => {
      const run = await onboarding.get({ user: "u1" });
      if (run === null || run.erased) return undefined;
      // `expired` and `cancelled` are built in for every flow; a run can be read in them.
      const state: "welcome" | "done" | "expired" | "cancelled" = run.state;
      const userId: string = run.data.userId;
      return `${state}${userId}${run.history.length}${run.timers.length}${run.effects.length}`;
    };
    const list = async (): Promise<number> =>
      (await onboarding.list({ state: ["welcome"], order: "updated", limit: 5 })).length +
      (await onboarding.list({ state: "expired" })).length;
    expect([typeof send, typeof get, typeof list, typeof onboarding.erase]).toEqual([
      "function",
      "function",
      "function",
      "function",
    ]);
  });
});

// ---------------------------------------------------------------------------
// PRD-150 task 1: what use() returns to a page
// ---------------------------------------------------------------------------

describe("flow.use(): types", () => {
  it("state is the declared states plus expired and cancelled; view is what view() returns", () => {
    const login = flow("login", {
      data: objectSchema<{ email?: string; attempts: number }>({ defaults: { attempts: 0 } }),
      initial: "identify",
      view: ({ data }) => ({ email: data.email ?? null, tries: data.attempts }),
      states: {
        identify: { on: { submit: "otp" } },
        otp: { on: { back: "identify" } },
        done: { final: true },
      },
    });
    const read = (): string => {
      const run = login.use();
      const state: "identify" | "otp" | "done" | "expired" | "cancelled" = run.state;
      // @ts-expect-error: a run can be expired or cancelled, so state is wider than the declared states
      const declared: "identify" | "otp" | "done" = run.state;
      const email: string | null = run.view.email;
      const tries: number = run.view.tries;
      // @ts-expect-error: data is never on the page, only what view() returns
      const leaked: unknown = run.view.attempts;
      const errors: Readonly<Record<string, string>> = run.errors;
      const id: string | null = run.id;
      const rev: number = run.rev;
      const resend: number | undefined = run.cooldowns.resend;
      const due: number | undefined = run.timers[0]?.dueAt;
      return `${state}${declared}${email}${tries}${String(leaked)}${errors.x}${id}${rev}${resend}${due}`;
    };
    const keyed = (): string => login.use({ id: "run_x" }).state;
    expect([typeof read, typeof keyed]).toEqual(["function", "function"]);
  });

  it("a flow without view(): view is null", () => {
    const plain = flow("plain", { initial: "a", states: { a: {} } });
    const read = (): null => plain.use().view;
    expect(typeof read).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// PRD-150 task 2: the handle sends only page events, typed from their schemas
// ---------------------------------------------------------------------------

describe("flow.use(): the handle's types", () => {
  function signIn() {
    return flow("sign-in", {
      data: objectSchema<{ email?: string }>({}),
      from: "page",
      initial: "identify",
      view: ({ data }) => ({ email: data.email ?? null }),
      states: {
        identify: {
          on: {
            submit: {
              input: objectSchema<{ identifier: string }>({ required: ["identifier"] }),
              handle: ({ input, to }) => to("otp", { email: input.identifier }),
            },
            hook: { from: "server", handle: "otp" },
          },
        },
        otp: {
          on: {
            verify: {
              input: objectSchema<{ code: string }>({ required: ["code"] }),
              handle: ({ to }) => to("done"),
            },
            resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
            back: "identify",
          },
        },
        done: { final: true },
      },
    });
  }

  it("send and event take only from: page events, with input typed from the schema", () => {
    const login = signIn();
    const page = async (): Promise<string> => {
      const run = login.use();
      await run.send("submit", { identifier: "ada" });
      await run.send("verify", { code: "123456" });
      await run.send("resend");
      await run.send("back");
      // @ts-expect-error: hook is server-only
      await run.send("hook");
      // @ts-expect-error: no such event
      await run.send("nonsense");
      // @ts-expect-error: verify's code is a string
      await run.send("verify", { code: 123456 });
      // @ts-expect-error: submit's input is required
      await run.send("submit");
      const action: string = run.event("verify");
      // @ts-expect-error: hook is server-only
      run.event("hook");
      const result = await run.send("back");
      const state: "identify" | "otp" | "done" | "expired" | "cancelled" = result.state;
      return `${action}${state}${result.applied}`;
    };
    expect(typeof page).toBe("function");
  });

  it("errors keys come from the schemas; view from view(); the status fields", () => {
    const login = signIn();
    const read = (): string => {
      const run = login.use();
      const identifier: string | undefined = run.errors.identifier;
      const code: string | undefined = run.errors.code;
      // @ts-expect-error: no schema has a password field
      const password: unknown = run.errors.password;
      const email: string | null = run.view.email;
      const pending: boolean = run.pending;
      const slow: boolean = run.slow;
      const error: "offline" | "unauthorized" | "refused" | "server-error" | null = run.error;
      const notice: string | null = run.notice;
      const left: number = run.cooldown("resend");
      const timeLeft: number | null = run.timeLeft;
      const can: boolean = run.can("verify");
      const verifying: boolean = run.isPending("verify");
      // @ts-expect-error: hook is server-only, so no page send of it is ever pending
      run.isPending("hook");
      // @ts-expect-error: no such event
      run.isPending("nonsense");
      const id: string | null = run.id;
      run.retry();
      return `${identifier}${code}${String(password)}${email}${pending}${slow}${error}${notice}${left}${timeLeft}${can}${verifying}${id}`;
    };
    expect(typeof read).toBe("function");
  });

  it("one event name in several states: errors has every state's fields", () => {
    const steps = flow("two-submits", {
      from: "page",
      initial: "identify",
      states: {
        identify: {
          on: {
            submit: {
              input: objectSchema<{ email: string }>({ required: ["email"] }),
              handle: ({ to }) => to("password"),
            },
          },
        },
        password: {
          on: {
            submit: {
              input: objectSchema<{ password: string }>({ required: ["password"] }),
              handle: ({ to }) => to("done"),
            },
          },
        },
        done: { final: true },
      },
    });
    const read = (): string => {
      const run = steps.use();
      const email: string | undefined = run.errors.email;
      const password: string | undefined = run.errors.password;
      // @ts-expect-error: no schema has a code field
      const code: unknown = run.errors.code;
      return `${email}${password}${String(code)}`;
    };
    expect(typeof read).toBe("function");
  });

  it("a flow that does not say from: page offers only the events marked so", () => {
    const order = flow("order-page", {
      initial: "checkout",
      on: { cancel: "closed", help: { from: "page", handle: "checkout" } },
      states: {
        checkout: { on: { pay: { from: "page", handle: "paid" }, paid: "paid" } },
        paid: { final: true },
        closed: { final: true },
      },
    });
    const page = async (): Promise<void> => {
      const run = order.use({ id: "run_x" });
      await run.send("pay");
      await run.send("help");
      // @ts-expect-error: paid comes from the payment provider
      await run.send("paid");
      // @ts-expect-error: cancel is server-only at the flow level
      await run.send("cancel");
    };
    expect(typeof page).toBe("function");
  });
});
