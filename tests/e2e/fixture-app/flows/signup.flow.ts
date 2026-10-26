import { devMail, flow } from "@fast/core/flow";

// PRD-151: the flow Studio's Flows and Mail panels e2e draw, search and operate on.
export const signup = flow("signup", {
  per: ({ email }: { email: string }) => email,
  idle: "1d",
  initial: "email",
  effects: {
    sendCode: async ({ email }: { email: string }) => {
      await devMail.send({
        to: email,
        subject: "Your sign-in code",
        text: "Your code is 123456",
        html: "<p>Your code is <strong>123456</strong></p>",
      });
    },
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
