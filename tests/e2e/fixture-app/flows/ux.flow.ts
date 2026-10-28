import { flow } from "@fast/core/flow";

// PRD-150 task 5: the user-experience rows of prd-149-flows/03 the other fixture flows do
// not reach (U3, U6 to U9, U14). Effects record what they would email, for /api/ux-mail.
// Named "ux-..." so they sort after signup, the flow Studio's own e2e expects first.

interface Sent {
  readonly to: string;
  readonly kind: string;
}

const outbox = globalThis as { __fixtureUxMail?: Sent[] };

function record(to: string, kind: string): void {
  (outbox.__fixtureUxMail ??= []).push({ to, kind });
}

/** What the ux flows emailed `to`, oldest first. */
export function uxMail(to: string): readonly string[] {
  return (outbox.__fixtureUxMail ?? []).filter((sent) => sent.to === to).map((sent) => sent.kind);
}

function schema<T>(field: string, check: (value: unknown) => T | null, message: string) {
  return {
    "~standard": {
      version: 1 as const,
      vendor: "fixture",
      validate(value: unknown) {
        const checked = check((value as Record<string, unknown> | null)?.[field]);
        return checked === null ? { issues: [{ message, path: [field] }] } : { value: checked };
      },
    },
  };
}

const email = schema(
  "email",
  (value) => (typeof value === "string" && value.includes("@") ? { email: value.trim() } : null),
  "Enter an email",
);

const code = schema(
  "code",
  (value) => (typeof value === "string" && /^\d{6}$/.test(value) ? { code: value } : null),
  "Enter the 6-digit code",
);

const TRIES = 5;

function attemptsOf(data: Readonly<Record<string, unknown>>): number {
  return typeof data.attempts === "number" ? data.attempts : 0;
}

// U3, U6, U7, U8: a code step with tries, a lockout and a resend cooldown.
export const uxCode = flow("ux-code", {
  from: "page",
  initial: "identify",
  view: ({ data }) => ({ identifier: typeof data.email === "string" ? data.email : null }),
  effects: {
    sendCode: ({ to }: { to: string }) => record(to, "code"),
    lockNotice: ({ to }: { to: string }) => record(to, "lock"),
  },
  states: {
    identify: {
      on: {
        submit: {
          input: email,
          handle: ({ input, to }) => to("otp", { email: input.email, attempts: 0 }),
        },
      },
    },
    otp: {
      enter: ({ data, effect }) => effect("sendCode", { to: String(data.email) }),
      on: {
        verify: {
          input: code,
          handle: ({ input, data, to, fail }) => {
            if (Object.is(input.code, "111111")) return to("done");
            const attempts = attemptsOf(data) + 1;
            if (attempts >= TRIES) return to("locked", { attempts });
            const left = TRIES - attempts;
            return fail(
              { code: `That code is not right, ${left} ${left === 1 ? "try" : "tries"} left` },
              { attempts },
            );
          },
        },
        resend: { cooldown: "30s", handle: ({ to }) => to("otp") },
        back: "identify",
      },
    },
    locked: {
      enter: ({ data, effect }) => effect("lockNotice", { to: String(data.email) }),
      after: { "15m": "identify" },
    },
    done: { final: true },
  },
});

// U9: a run left alone past `idle` ends as `expired`, and the page says so.
export const uxExpiry = flow("ux-expiry", {
  from: "page",
  idle: "2s",
  initial: "identify",
  view: ({ data }) => ({ identifier: typeof data.email === "string" ? data.email : null }),
  states: {
    identify: {
      on: {
        submit: { input: email, handle: ({ input, to }) => to("waiting", { email: input.email }) },
      },
    },
    waiting: { on: { finish: "done" } },
    done: { final: true },
  },
});

// U14: onboarding emails on a schedule; finishing early cancels the rest.
export const uxOnboarding = flow.steps(
  "ux-onboarding",
  {
    per: "user",
    userKey: "userId",
    until: "finished",
    effects: {
      welcome: ({ to }: { to: string }) => record(to, "welcome"),
      nudge: ({ to }: { to: string }) => record(to, "nudge"),
    },
  },
  [
    ({ data, effect }) => effect("welcome", { to: String(data.userId) }),
    "1h",
    ({ data, effect }) => effect("nudge", { to: String(data.userId) }),
  ],
);
