import { Fast } from "@fast/core";
import { flow } from "@fast/core/flow";

// PRD-150 task 4 (FR6): a sign-in whose code email carries a link. The e2e reads the link
// through /api/flow-link, as a person would from their mailbox. Signing in is a cookie the
// step sets on whichever browser's request applied it.

type Mode = "continue-here" | "code" | "approve";
const MODES: readonly string[] = ["continue-here", "code", "approve"];

const sent = globalThis as { __fixtureFlowLinks?: Map<string, string> };

/** The last link sent to `email`, for the e2e's mailbox. */
export function lastLink(email: string): string | null {
  return sent.__fixtureFlowLinks?.get(email) ?? null;
}

function schema<T>(check: (value: Record<string, unknown>) => T | null, message: string) {
  return {
    "~standard": {
      version: 1 as const,
      vendor: "fixture",
      validate(value: unknown) {
        const checked = check((value ?? {}) as Record<string, unknown>);
        return checked === null ? { issues: [{ message, path: ["email"] }] } : { value: checked };
      },
    },
  };
}

const identify = schema((value) => {
  const email = typeof value.email === "string" ? value.email.trim() : "";
  const mode = MODES.includes(String(value.mode)) ? (value.mode as Mode) : "continue-here";
  return email.includes("@") ? { email, mode } : null;
}, "Enter an email");

const code = schema(
  (value) => (typeof value.code === "string" ? { code: value.code } : null),
  "Enter the code",
);

const answer = schema(
  (value) => (typeof value.approved === "boolean" ? { approved: value.approved } : null),
  "approved is yes or no",
);

// Named to sort after signup, the flow Studio's own e2e expects to see first.
export const signin = flow("web-signin", {
  from: "page",
  initial: "identify",
  view: ({ data }) => ({ identifier: typeof data.email === "string" ? data.email : null }),
  states: {
    identify: {
      on: {
        submit: {
          input: identify,
          handle: ({ input, to }) => to("otp", { email: input.email, mode: input.mode }),
        },
      },
    },
    otp: {
      enter: ({ data, link }) => {
        const mode = data.mode as Mode;
        const url = link(Object.is(mode, "approve") ? "answer" : "viaLink", { otherDevice: mode });
        (sent.__fixtureFlowLinks ??= new Map()).set(String(data.email), url);
      },
      on: {
        verify: {
          input: code,
          handle: ({ input, to, fail }) =>
            Object.is(input.code, "111111") ? to("done") : fail({ code: "That code is not right" }),
        },
        viaLink: { from: "server", handle: "done" },
        answer: {
          from: "server",
          input: answer,
          handle: ({ input, to }) => to(input.approved ? "done" : "locked"),
        },
      },
    },
    locked: { final: true },
    done: {
      final: true,
      redirect: "/flow-signin/home",
      enter: () => {
        Fast.server?.cookies.set("fixture-signed-in", "1", { path: "/", sameSite: "lax" });
      },
    },
  },
});
