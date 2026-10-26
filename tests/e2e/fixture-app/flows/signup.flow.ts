import { flow } from "@fast/core/flow";

// PRD-151: the flow Studio's Flows panel e2e draws, searches and operates on.
export const signup = flow("signup", {
  per: ({ email }: { email: string }) => email,
  idle: "1d",
  initial: "email",
  effects: {
    sendCode: (_args: { email: string }) => undefined,
    nudge: () => undefined,
  },
  on: { restart: "email" },
  states: {
    email: {
      on: { submit: { handle: ({ to }) => to("code") } },
    },
    code: {
      enter: ({ data, effect }) => effect("sendCode", { email: String(data.email ?? "") }),
      on: {
        verify: {
          handle: ({ input, to, fail }) =>
            (input as { code?: string } | undefined)?.code === "123456"
              ? to("done")
              : fail({ code: "That code is not right" }),
        },
        resend: "code",
      },
      after: { "10m": "email", "1h": { effect: "nudge" } },
    },
    done: { final: true },
  },
});
