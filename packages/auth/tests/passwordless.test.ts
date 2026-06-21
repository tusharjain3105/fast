import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { magicLink, otp } from "../src/providers";
import { authSchema } from "../src/schema";

const VALID_SECRET = "passwordless-test-secret-long-enough";
const BASE_URL = "http://localhost:3000";

function makeApp(providers: Parameters<typeof createAuth>[0]["providers"]) {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });
  const auth = createAuth({
    providers,
    session: { adapter: "cookie", secret: VALID_SECRET },
    db,
  });
  const app = new Elysia({ aot: false }).use(auth.plugin);
  return { app, auth };
}

async function status(app: Elysia, path: string, method = "GET", body?: unknown): Promise<number> {
  const req = new Request(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await app.handle(req)).status;
}

// ---------------------------------------------------------------------------
// Task 2: magic link + OTP provider factories
// ---------------------------------------------------------------------------
describe("magicLink() / otp() — factory shape", () => {
  it("magicLink() returns a typed provider carrying the transport", () => {
    const send = async () => {};
    const p = magicLink({ sendMagicLink: send });
    expect(p.type).toBe("magicLink");
    expect(p.sendMagicLink).toBe(send);
  });

  it("otp() defaults via to 'email' and carries the transport", () => {
    const send = async () => {};
    const p = otp({ sendOTP: send });
    expect(p.type).toBe("otp");
    expect(p.via).toBe("email");
    expect(p.sendOTP).toBe(send);
  });

  it("otp() accepts via: 'sms'", () => {
    const p = otp({ via: "sms", sendOTP: async () => {} });
    expect(p.via).toBe("sms");
  });
});

describe("magicLink() / otp() — route registration", () => {
  it("registers the magic-link sign-in route (not 404)", async () => {
    const { app } = makeApp([magicLink({ sendMagicLink: async () => {} })]);
    const s = await status(app, "/auth/sign-in/magic-link", "POST", { email: "a@example.com" });
    expect(s).not.toBe(404);
  });

  it("registers the email-OTP send route (not 404)", async () => {
    const { app } = makeApp([otp({ sendOTP: async () => {} })]);
    const s = await status(app, "/auth/email-otp/send-verification-otp", "POST", {
      email: "a@example.com",
      type: "sign-in",
    });
    expect(s).not.toBe(404);
  });
});

describe("magicLink() / otp() — transport invocation", () => {
  it("invokes the supplied magic-link transport with the email", async () => {
    let captured: { email: string; url: string } | null = null;
    const { app } = makeApp([
      magicLink({
        sendMagicLink: async (data) => {
          captured = { email: data.email, url: data.url };
        },
      }),
    ]);
    await status(app, "/auth/sign-in/magic-link", "POST", { email: "link@example.com" });
    expect(captured).not.toBeNull();
    const link = captured as unknown as { email: string; url: string };
    expect(link.email).toBe("link@example.com");
    expect(typeof link.url).toBe("string");
  });

  it("invokes the supplied OTP transport with a generated code", async () => {
    let captured: { email: string; otp: string } | null = null;
    const { app } = makeApp([
      otp({
        sendOTP: async (data) => {
          captured = { email: data.email, otp: data.otp };
        },
      }),
    ]);
    await status(app, "/auth/email-otp/send-verification-otp", "POST", {
      email: "otp@example.com",
      type: "sign-in",
    });
    expect(captured).not.toBeNull();
    const code = captured as unknown as { email: string; otp: string };
    expect(code.email).toBe("otp@example.com");
    expect(code.otp.length).toBeGreaterThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// Task 2: production guard for missing transport
// ---------------------------------------------------------------------------
describe("passwordless — transport config validation", () => {
  const prev = Bun.env.NODE_ENV;
  beforeEach(() => {
    Bun.env.NODE_ENV = prev;
  });

  it("throws in production when a transport is omitted", () => {
    Bun.env.NODE_ENV = "production";
    const client = new Database(":memory:");
    const db = drizzle(client, { schema: authSchema });
    expect(() =>
      createAuth({
        providers: [otp({})],
        session: { adapter: "cookie", secret: VALID_SECRET },
        db,
      }),
    ).toThrow();
    Bun.env.NODE_ENV = prev;
  });

  it("does not throw in non-production when a transport is omitted (dev console fallback)", () => {
    Bun.env.NODE_ENV = "development";
    const client = new Database(":memory:");
    const db = drizzle(client, { schema: authSchema });
    expect(() =>
      createAuth({
        providers: [magicLink({})],
        session: { adapter: "cookie", secret: VALID_SECRET },
        db,
      }),
    ).not.toThrow();
    Bun.env.NODE_ENV = prev;
  });
});
