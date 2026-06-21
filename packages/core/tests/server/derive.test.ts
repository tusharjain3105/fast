import { describe, expect, it } from "bun:test";

import { Elysia } from "elysia";

import { deriveLocale, deriveUser } from "../../src/server/derive";

// ---------------------------------------------------------------------------
// Task 4: deriveUser — Elysia plugin
// ---------------------------------------------------------------------------
describe("deriveUser — unauthenticated request", () => {
  it("attaches null user when no session cookie is present", async () => {
    const app = new Elysia()
      .use(deriveUser(async () => null))
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/me", (ctx: any) => ({ user: ctx.user }));

    const response = await app.handle(new Request("http://localhost/me"));
    const data = (await response.json()) as { user: unknown };
    expect(data.user).toBeNull();
  });
});

describe("deriveUser — authenticated request", () => {
  it("attaches populated user when session cookie contains valid JSON", async () => {
    const getUser = async (session: Record<string, unknown>) => ({
      id: session.userId,
      name: "Alice",
    });

    const app = new Elysia()
      .use(deriveUser(getUser))
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/me", (ctx: any) => ({ user: ctx.user }));

    const sessionJson = JSON.stringify({ userId: 42 });
    const response = await app.handle(
      new Request("http://localhost/me", {
        headers: { Cookie: `session=${encodeURIComponent(sessionJson)}` },
      }),
    );
    const data = (await response.json()) as { user: { id: number; name: string } };
    expect(data.user).not.toBeNull();
    expect(data.user.id).toBe(42);
    expect(data.user.name).toBe("Alice");
  });

  it("attaches null user when session cookie JSON is invalid", async () => {
    const app = new Elysia()
      .use(deriveUser(async () => ({ id: 1 })))
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/me", (ctx: any) => ({ user: ctx.user }));

    const response = await app.handle(
      new Request("http://localhost/me", {
        headers: { Cookie: "session=not-valid-json" },
      }),
    );
    const data = (await response.json()) as { user: unknown };
    expect(data.user).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 4: deriveLocale — Elysia plugin
// ---------------------------------------------------------------------------
describe("deriveLocale — Accept-Language parsing", () => {
  it("defaults to 'en' when Accept-Language header is absent", async () => {
    const app = new Elysia()
      .use(deriveLocale())
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/", (ctx: any) => ({ locale: ctx.locale }));

    const response = await app.handle(new Request("http://localhost/"));
    const data = (await response.json()) as { locale: string };
    expect(data.locale).toBe("en");
  });

  it("returns the primary locale from a simple Accept-Language value", async () => {
    const app = new Elysia()
      .use(deriveLocale())
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/", (ctx: any) => ({ locale: ctx.locale }));

    const response = await app.handle(
      new Request("http://localhost/", {
        headers: { "Accept-Language": "fr-CH" },
      }),
    );
    const data = (await response.json()) as { locale: string };
    expect(data.locale).toBe("fr-CH");
  });

  it("returns the highest-quality locale from a weighted list", async () => {
    const app = new Elysia()
      .use(deriveLocale())
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/", (ctx: any) => ({ locale: ctx.locale }));

    const response = await app.handle(
      new Request("http://localhost/", {
        headers: { "Accept-Language": "fr;q=0.9, de;q=0.7, en;q=1.0" },
      }),
    );
    const data = (await response.json()) as { locale: string };
    expect(data.locale).toBe("en");
  });

  it("returns 'en' when Accept-Language is only a wildcard", async () => {
    const app = new Elysia()
      .use(deriveLocale())
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/", (ctx: any) => ({ locale: ctx.locale }));

    const response = await app.handle(
      new Request("http://localhost/", {
        headers: { "Accept-Language": "*" },
      }),
    );
    const data = (await response.json()) as { locale: string };
    expect(data.locale).toBe("en");
  });

  it("handles a complex multi-locale Accept-Language header", async () => {
    const app = new Elysia()
      .use(deriveLocale())
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia derive context shape varies at runtime
      .get("/", (ctx: any) => ({ locale: ctx.locale }));

    const response = await app.handle(
      new Request("http://localhost/", {
        // fr-CH is first with q=1.0 (implicit), en is last with lowest q
        headers: { "Accept-Language": "fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5" },
      }),
    );
    const data = (await response.json()) as { locale: string };
    expect(data.locale).toBe("fr-CH");
  });
});
