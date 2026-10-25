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
          enter: ({ data, effect }) => effect("send-code", (key) => [data.accountId, key]),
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
      states: {
        only: {
          enter: ({ db, effect }) => {
            db.write((tx) => tx.exec("SELECT 1"));
            effect("ping", (key) => key);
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
      states: {
        a: { on: { go: { handle: ({ to }) => to("b") } } },
        b: { enter: ({ effect }) => effect("arrived", (key) => key) },
      },
    });
    const initial: "a" | "b" = busy.initial;
    expect(initial).toBe("a");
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
});
