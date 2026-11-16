// PRD-154 step 4 review: the sign-in a Studio build starts from. It is a dev stand-in, an
// unsigned `user` cookie holding an email that anyone could forge, so the one module that reads
// and sets it refuses in production (NODE_ENV=production, which `fast start` sets) until the app
// signs people in with @fast/session. The app's own test proves the refusal on every check.

import { DEV_USER_COOKIE } from "./dev-users";

export const SIGN_IN_MODULE = "server/sign-in.ts";

const SIGN_IN = `// Who is signed in: the email in the \`${DEV_USER_COOKIE}\` cookie, which routes/login.tsx sets in dev
// and Fast Studio's dev sign-in sets for its preview. The cookie is not signed, so anyone could
// forge it: production refuses it until the app signs people in with @fast/session. Read the
// signed-in user only through this module.

export const SIGN_IN_COOKIE = ${JSON.stringify(DEV_USER_COOKIE)};

export const PRODUCTION_REFUSAL =
  "Sign-in here is Fast Studio's dev stand-in: an unsigned \`${DEV_USER_COOKIE}\` cookie anyone could forge, " +
  "so production refuses it. Sign people in with @fast/session before deploying.";

function refuseInProduction(): void {
  if (process.env.NODE_ENV === "production") throw new Error(PRODUCTION_REFUSAL);
}

/** The signed-in email, or null. Throws in production. */
export function signedInEmail(cookies: { get(name: string): string | undefined }): string | null {
  refuseInProduction();
  const value = cookies.get(SIGN_IN_COOKIE)?.trim() ?? "";
  return value === "" ? null : value;
}

/** The Set-Cookie header that signs \`email\` in. Throws in production. */
export function signInCookie(email: string): string {
  refuseInProduction();
  return \`\${SIGN_IN_COOKIE}=\${encodeURIComponent(email)}; Path=/; HttpOnly; SameSite=Lax\`;
}

/** The Set-Cookie header that signs out. */
export function signOutCookie(): string {
  return \`\${SIGN_IN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0\`;
}
`;

const LOGIN = `import { CSRF_FIELD, csrfToken, route } from "@fast/core/server";
import { z } from "zod";

import { signInCookie } from "../server/sign-in";
import type { PageProps } from "./$types";

const SignIn = z.object({ email: z.string().trim().toLowerCase().min(3) });

// Signs in by email (dev only: server/sign-in.ts refuses in production).
export const POST = route({ body: SignIn }, ({ body }) => {
  return new Response(null, {
    status: 303,
    headers: { Location: "/", "Set-Cookie": signInCookie(body.email) },
  });
});

// Every form post carries the visitor's CSRF token, or the server refuses it (403).
export function loader(): { csrf: string } {
  return { csrf: csrfToken() };
}

export const title = "Sign in";

export default function Login({ data }: PageProps<typeof loader>) {
  return (
    <main>
      <h1>Sign in</h1>
      <form method="post" action="/login">
        <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
        <label>
          Email <input type="email" name="email" required autocomplete="email" />
        </label>
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}
`;

const ADMIN_MIDDLEWARE = `import { type Middleware, redirectResponse } from "@fast/core/server";

import { signedInEmail } from "../../server/sign-in";

// Runs on the server for every request under /admin. Who is signed in comes from
// server/sign-in.ts, which refuses in production until the app uses @fast/session.
const middleware: Middleware = async (ctx, next) => {
  const user = signedInEmail(ctx.cookies);
  if (user === null) return redirectResponse("/login");
  ctx.session = { user };
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;
`;

const SIGN_IN_TEST = `import { afterEach, describe, expect, it } from "bun:test";

import middleware from "../routes/admin/_middleware";
import { signedInEmail, signInCookie } from "../server/sign-in";

// Written by Fast Studio: the dev sign-in must never work in production.
const before = process.env.NODE_ENV;
const forged = { get: (name: string) => (name === "user" ? "admin@x" : undefined) };

afterEach(() => {
  if (before === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = before;
});

describe("sign-in: Fast Studio's dev stand-in", () => {
  it("production refuses a forged Cookie: user=admin@x, and signs no one in", async () => {
    process.env.NODE_ENV = "production";
    expect(() => signedInEmail(forged)).toThrow(/@fast\\/session/);
    expect(() => signInCookie("admin@x")).toThrow(/@fast\\/session/);
    const ctx = { cookies: forged } as unknown as Parameters<typeof middleware>[0];
    await expect(
      Promise.resolve().then(() => middleware(ctx, async () => new Response("in"))),
    ).rejects.toThrow(/@fast\\/session/);
  });

  it("dev reads the cookie", () => {
    process.env.NODE_ENV = "development";
    expect(signedInEmail(forged)).toBe("admin@x");
  });
});
`;

/** The files the sign-in starts from, by app-relative path. */
export function signInFiles(): Record<string, string> {
  return {
    [SIGN_IN_MODULE]: SIGN_IN,
    "routes/login.tsx": LOGIN,
    "routes/admin/_middleware.ts": ADMIN_MIDDLEWARE,
    "tests/sign-in.test.ts": SIGN_IN_TEST,
  };
}
