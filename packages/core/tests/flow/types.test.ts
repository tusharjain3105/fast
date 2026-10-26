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
