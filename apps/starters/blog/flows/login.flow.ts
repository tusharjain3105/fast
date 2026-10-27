// Sign-in and sign-up as one flow, rendered by routes/login/index.tsx.
//
// identify -> password (or otp when the account prefers codes) -> done
//          -> create (an email with no account: choose a password)  -> done
// password -> otp on a device the account has not used, locked after 5 wrong tries
//
// The run lives in the database and the visitor's HttpOnly cookie, so a refresh, a second
// tab or a slow network never loses the step or sends a second code.
import { Fast } from "@fast/core";
import { flow } from "@fast/core/flow";
import { z } from "zod";

import {
  accountById,
  checkPassword,
  codeMatches,
  createAccount,
  DEVICE_COOKIE,
  DEVICE_COOKIE_MAX_AGE,
  deviceIdFrom,
  findAccount,
  knownDevice,
  maskEmail,
  newCodeNonce,
  newDeviceId,
  rememberDevice,
  signInCode,
  unlockAccount,
} from "../lib/accounts.server";
import { mailReady, send } from "../lib/mail";
import { Email } from "../lib/schemas";
import { signIn } from "../session";
import { newDeviceCheck } from "./new-device.flow";
import { onboarding } from "./onboarding.flow";

const TRIES = 5;

type CodeMail = { to: string; nonce: string; link: string };
type To = { to: string };

function triesLeft(attempts: number): string {
  const left = TRIES - attempts;
  return `${left} ${left === 1 ? "try" : "tries"} left`;
}

function deviceLabel(request: Request | undefined): string {
  const agent = request?.headers.get("user-agent") ?? "";
  const browser = /Firefox\//.test(agent)
    ? "Firefox"
    : /Edg\//.test(agent)
      ? "Edge"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "a browser";
  const system = /iPhone|iPad/.test(agent)
    ? "iOS"
    : /Android/.test(agent)
      ? "Android"
      : /Mac OS X/.test(agent)
        ? "macOS"
        : /Windows/.test(agent)
          ? "Windows"
          : /Linux/.test(agent)
            ? "Linux"
            : "an unknown system";
  return `${browser} on ${system}`;
}

export const login = flow("login", {
  // Saved with the run, on the server only. The page sees what view() returns.
  data: z.object({
    email: z.string().default(""),
    userId: z.number().optional(),
    attempts: z.number().default(0),
    newDevice: z.boolean().default(false),
    created: z.boolean().default(false),
    codeNonce: z.string().optional(),
  }),
  from: "page",
  per: "visitor",
  idle: "30m",
  initial: "identify",
  urls: false,

  // The code itself is never stored: it is derived from the nonce saved with the step.
  effects: {
    sendCode: ({ to, nonce, link }: CodeMail, { key }) =>
      send(
        {
          to,
          subject: `Your sign-in code: ${signInCode(nonce)}`,
          text:
            `Your sign-in code is ${signInCode(nonce)}. It works for 10 minutes.\n\n` +
            `Or open this link to sign in:\n${link}\n\n` +
            "If you did not try to sign in, ignore this email.",
        },
        { key },
      ),
    lockNotice: ({ to }: To, { key }) =>
      send(
        {
          to,
          subject: "Sign-in paused for 15 minutes",
          text:
            "Someone entered the wrong password or code for your account 5 times, so sign-in " +
            "is paused for 15 minutes. If it was not you, your account is still safe.",
        },
        { key },
      ),
  },

  view: ({ data }) => ({ identifier: data.email === "" ? null : maskEmail(data.email) }),

  states: {
    identify: {
      title: "Sign in",
      on: {
        submit: {
          input: z.object({ email: Email }),
          handle({ input, to, fail, request }) {
            const account = findAccount(input.email);
            const fresh = { email: input.email, attempts: 0, created: false };
            if (account === null) return to("create", fresh);
            const codes = mailReady();
            if (account.locked && !codes) {
              return fail({ email: "This account is locked. Contact the site's owner." });
            }
            const known = knownDevice(account.id, deviceIdFrom(request));
            const patch = { ...fresh, userId: account.id, newDevice: !known };
            if (codes && (account.prefersCode || account.locked)) {
              return to("otp", { ...patch, codeNonce: newCodeNonce() });
            }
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
            password: z.string().min(6, "A password needs 6 or more characters.").max(200),
          }),
          async handle({ input, data, to, fail }) {
            const account = await createAccount(data.email, input.password);
            if (account === null) return fail({ password: "That email was just registered." });
            return to("done", { userId: account.id, created: true, newDevice: false });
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
            if (await checkPassword(data.userId ?? 0, input.password)) {
              // A new device confirms with a code, when the site can send one.
              if (data.newDevice && mailReady()) {
                return to("otp", { attempts: 0, codeNonce: newCodeNonce() });
              }
              return to("done");
            }
            const attempts = data.attempts + 1;
            if (attempts >= TRIES) return to("locked", { attempts });
            return fail({ password: `Wrong password, ${triesLeft(attempts)}` }, { attempts });
          },
        },
        useOtp: {
          handle: ({ to, fail }) =>
            mailReady()
              ? to("otp", { attempts: 0, codeNonce: newCodeNonce() })
              : fail({ password: "Sign-in codes are not available on this site." }),
        },
        back: "identify",
      },
    },

    otp: {
      title: "Check your email",
      // Every entry sends one code, however often the click that caused it was retried.
      enter: ({ data, effect, link }) =>
        effect("sendCode", {
          to: data.email,
          nonce: data.codeNonce ?? "",
          link: link("viaLink", { otherDevice: "code" }),
        }),
      after: { "10m": "identify" },
      on: {
        verify: {
          input: z.object({
            code: z
              .string()
              .trim()
              .regex(/^\d{6}$/, "Enter the 6-digit code."),
          }),
          handle({ input, data, to, fail }) {
            if (codeMatches(data.codeNonce, input.code)) return to("done");
            const attempts = data.attempts + 1;
            if (attempts >= TRIES) return to("locked", { attempts });
            return fail({ code: `That code is not right, ${triesLeft(attempts)}` }, { attempts });
          },
        },
        resend: {
          cooldown: "30s",
          handle: ({ to }) => to("otp", { codeNonce: newCodeNonce() }),
        },
        back: "identify",
        // What the email's link applies; on another device it shows a code to type here.
        viaLink: { from: "server", handle: "done" },
      },
    },

    locked: {
      title: "Too many tries",
      enter: ({ data, effect }) => {
        if (mailReady()) effect("lockNotice", { to: data.email });
      },
      after: { "15m": "identify" },
    },

    done: {
      final: true,
      title: "Signed in",
      redirect: "/",
      async enter({ data, request, start }) {
        const account = accountById(data.userId ?? 0);
        if (account === null) throw new Error("login: done without an account");
        if (account.locked) unlockAccount(account.id);
        await signIn(account);

        const cookies = Fast.server?.cookies;
        let deviceId = deviceIdFrom(request);
        if (deviceId === null) {
          deviceId = newDeviceId();
          cookies?.set(DEVICE_COOKIE, deviceId, { maxAge: DEVICE_COOKIE_MAX_AGE });
        }
        const label = deviceLabel(request);
        rememberDevice(account.id, deviceId, label);

        if (!mailReady()) return;
        if (data.newDevice) {
          await start(newDeviceCheck, {
            checkId: crypto.randomUUID(),
            userId: account.id,
            email: account.email,
            device: label,
          });
        }
        // A new account only: a returning one has already been welcomed.
        if (data.created) {
          await start(onboarding, { userId: String(account.id), email: account.email });
        }
      },
    },
  },
});
