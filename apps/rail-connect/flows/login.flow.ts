// Sign-in and sign-up as one flow, rendered by routes/(auth)/login.tsx. Modelled on the blog
// starter's login flow, identified by mobile number.
//
// identify -> password -> done           (a known account)
//          -> create -> otp -> done      (a new mobile: the account is created only once the
//                                         code proves the number, so nobody can squat one)
// password -> otp (a code instead)
// 5 wrong passwords or codes for an identifier in 15 minutes -> locked
import { flow } from "@fast/core/flow";
import { z } from "zod";

import db from "../db";
import { notify } from "../server/adapters/notify/index.server";
import {
  accountById,
  checkPassword,
  createAccount,
  findAccount,
  normaliseIdentifier,
  normaliseMobile,
} from "../server/auth/accounts.server";
import { codeMatches, newCodeNonce, signInCode } from "../server/auth/codes.server";
import { MAX_FAILURES, signInLimits } from "../server/auth/limits.server";
import { signIn } from "../server/auth/session.server";
import { signInCodeRefusal } from "../server/limits.server";

const limits = signInLimits(db._db);
const TOO_MANY_CODES = "Too many codes were sent to this number. Try again in 15 minutes.";
const BUSY = "Too many sign-in tries at once. Wait a moment and try again.";

function triesLeft(failures: number): string {
  const left = MAX_FAILURES - failures;
  return `${left} ${left === 1 ? "try" : "tries"} left`;
}

function maskMobile(mobile: string): string {
  return `+91 ${mobile.slice(3, 5)}xxxxxx${mobile.slice(-2)}`;
}

export const login = flow("login", {
  data: z.object({
    identifier: z.string().default(""),
    mobile: z.string().default(""),
    name: z.string().default(""),
    userId: z.number().optional(),
    codeNonce: z.string().optional(),
    // Sign-up: the chosen password's hash, kept until the code proves the number.
    passwordHash: z.string().optional(),
    creating: z.boolean().default(false),
  }),
  from: "page",
  per: "visitor",
  idle: "30m",
  initial: "identify",
  secret: ["password", "code", "passwordHash"],

  effects: {
    sendCode: ({ to, code }: { to: string; code: string }, { key }) =>
      notify.sms(
        to,
        `${code} is your rail-connect sign-in code. It works for 10 minutes. Do not share it.`,
        { key },
      ),
  },

  // Never the account's name: anyone can type a number, and a name must not answer it.
  view: ({ data }) => ({ mobile: data.mobile === "" ? null : maskMobile(data.mobile) }),

  states: {
    identify: {
      title: "Sign in",
      on: {
        submit: {
          input: z.object({
            identifier: z.string().trim().min(1, "Enter your mobile number.").max(100),
          }),
          handle({ input, to, fail }) {
            const key = normaliseIdentifier(input.identifier);
            if (key === null) {
              return fail({ identifier: "Enter a 10-digit mobile number or your email." });
            }
            const account = findAccount(key);
            if (account === null) {
              if (normaliseMobile(input.identifier) === null) {
                return fail({
                  identifier: "No account uses this email. Sign up with your mobile number.",
                });
              }
              return to("create", {
                identifier: key,
                mobile: key,
                userId: undefined,
                creating: true,
              });
            }
            const patch = {
              identifier: key,
              mobile: account.mobile,
              userId: account.id,
              creating: false,
            };
            if (limits.isLocked(key)) return to("locked", patch);
            return to("password", patch);
          },
        },
      },
    },

    create: {
      title: "Create your account",
      on: {
        submit: {
          input: z.object({
            name: z.string().trim().min(2, "Enter your name as on your ID.").max(60),
            password: z.string().min(6, "A password needs 6 or more characters.").max(200),
          }),
          async handle({ input, data, request, to, fail }) {
            if (findAccount(data.identifier) !== null) {
              return fail({ name: "That number was just registered. Sign in instead." });
            }
            const refused = signInCodeRefusal(request);
            if (refused !== null) return fail({ name: refused });
            if (!limits.claimCode(data.identifier)) return fail({ name: TOO_MANY_CODES });
            return to("otp", {
              name: input.name,
              passwordHash: await Bun.password.hash(input.password),
              codeNonce: newCodeNonce(),
            });
          },
        },
        back: "identify",
      },
    },

    password: {
      title: "Enter your password",
      on: {
        submit: {
          input: z.object({ password: z.string().min(1, "Enter your password.").max(200) }),
          async handle({ input, data, to, fail }) {
            // Claimed before the slow hash check, so parallel guesses cannot all pass the limit.
            const tried = limits.claimTry(data.identifier);
            if (tried.kind === "locked") return to("locked");
            if (tried.kind === "busy") return fail({ password: BUSY });
            const right = await limits.checkTry(tried, () =>
              checkPassword(data.userId ?? 0, input.password),
            );
            if (right) {
              limits.releaseTry(tried);
              return to("done");
            }
            const failures = limits.failTry(tried);
            if (failures >= MAX_FAILURES) return to("locked");
            return fail({ password: `Wrong password, ${triesLeft(failures)}.` });
          },
        },
        useOtp: {
          handle({ data, request, to, fail }) {
            const refused = signInCodeRefusal(request);
            if (refused !== null) return fail({ password: refused });
            if (!limits.claimCode(data.identifier)) return fail({ password: TOO_MANY_CODES });
            return to("otp", { codeNonce: newCodeNonce() });
          },
        },
        back: "identify",
      },
    },

    otp: {
      title: "Enter the code we sent",
      // One SMS per entry into this state, however often the click that caused it was retried.
      enter({ data, effect }) {
        effect("sendCode", { to: data.mobile, code: signInCode(data.codeNonce ?? "") });
      },
      after: { "10m": "identify" },
      on: {
        verify: {
          input: z.object({
            code: z
              .string()
              .trim()
              .regex(/^\d{6}$/, "Enter the 6-digit code."),
          }),
          async handle({ input, data, to, fail }) {
            const tried = limits.claimTry(data.identifier);
            if (tried.kind === "locked") return to("locked");
            if (tried.kind === "busy") return fail({ code: BUSY });
            if (await limits.checkTry(tried, () => codeMatches(data.codeNonce, input.code))) {
              limits.releaseTry(tried);
              if (!data.creating) return to("done");
              const account = await createAccount({
                mobile: data.mobile,
                name: data.name,
                passwordHash: data.passwordHash ?? "",
              });
              if (account === null) {
                return fail({ code: "That number was registered meanwhile. Sign in instead." });
              }
              return to("done", { userId: account.id, passwordHash: undefined });
            }
            const failures = limits.failTry(tried);
            if (failures >= MAX_FAILURES) return to("locked");
            return fail({ code: `That code is not right, ${triesLeft(failures)}.` });
          },
        },
        resend: {
          cooldown: "30s",
          handle({ data, request, to, fail }) {
            const refused = signInCodeRefusal(request);
            if (refused !== null) return fail({ code: refused });
            if (!limits.claimCode(data.identifier)) return fail({ code: TOO_MANY_CODES });
            return to("otp", { codeNonce: newCodeNonce() });
          },
        },
        back: "identify",
      },
    },

    locked: {
      title: "Too many tries",
      after: { "15m": "identify" },
    },

    done: {
      final: true,
      title: "Signed in",
      async enter({ data }) {
        const account = accountById(data.userId ?? 0);
        if (account === null) throw new Error("login: done without an account");
        limits.clearFailures(data.identifier);
        await signIn(account);
      },
    },
  },
});
