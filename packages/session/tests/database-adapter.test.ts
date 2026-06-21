import { beforeEach, describe, expect, it } from "bun:test";

import { createSession } from "../src/create-session";

// ---------------------------------------------------------------------------
// Task 3: Database adapter
// ---------------------------------------------------------------------------

const SECRET = "a".repeat(32);

// The database adapter requires a sessions table. We use an in-memory SQLite
// instance via @fast/db for tests.
let session: ReturnType<typeof createSession>;

beforeEach(async () => {
  session = createSession({
    adapter: "database",
    secret: SECRET,
    db: await createTestDb(),
  });
});

async function createTestDb() {
  const { createDb } = await import("@fast/db");
  return createDb({ adapter: "sqlite", url: ":memory:" });
}

describe("database adapter — set() / get()", () => {
  it("set() creates a DB row and sets a session ID cookie", async () => {
    const response = new Response("ok");
    await session.set(response, { userId: "db-u1" });

    const cookie = response.headers.get("Set-Cookie");
    expect(cookie).not.toBeNull();
    expect(cookie).toInclude("fast_session=");
    expect(cookie).toInclude("HttpOnly");
  });

  it("get() retrieves data stored by set()", async () => {
    const response = new Response("ok");
    await session.set(response, { userId: "db-u2", role: "viewer" });

    const cookieHeader = response.headers.get("Set-Cookie") ?? "";
    const cookieValue = cookieHeader.split(";")[0];

    const request = new Request("http://localhost/", {
      headers: { Cookie: cookieValue },
    });
    const data = await session.get(request);
    expect(data).not.toBeNull();
    expect(data?.userId).toBe("db-u2");
    expect(data?.role).toBe("viewer");
  });

  it("get() returns null when session ID not in DB", async () => {
    const request = new Request("http://localhost/", {
      headers: { Cookie: "fast_session=nonexistent-id" },
    });
    const data = await session.get(request);
    expect(data).toBeNull();
  });

  it("get() returns null when session has expired", async () => {
    // Create session with maxAge=-1 so it expires immediately
    const expiredSession = createSession({
      adapter: "database",
      secret: SECRET,
      maxAge: -1,
      // oxlint-disable-next-line typescript/no-explicit-any -- Private property access for testing
      db: (session as any)._db,
    });

    const response = new Response("ok");
    await expiredSession.set(response, { userId: "expired" });

    const cookieValue = (response.headers.get("Set-Cookie") ?? "").split(";")[0];
    const request = new Request("http://localhost/", {
      headers: { Cookie: cookieValue },
    });
    const data = await expiredSession.get(request);
    expect(data).toBeNull();
  });
});

describe("database adapter — destroy()", () => {
  it("destroy() removes the DB row and clears the cookie", async () => {
    const setResponse = new Response("ok");
    await session.set(setResponse, { userId: "db-u3" });
    const cookieValue = (setResponse.headers.get("Set-Cookie") ?? "").split(";")[0];

    const destroyResponse = new Response("ok");
    // Copy session ID cookie into the destroy response request
    const destroyRequest = new Request("http://localhost/", {
      headers: { Cookie: cookieValue },
    });

    await session.destroy(destroyResponse, destroyRequest);

    // Cookie should be cleared
    const clearCookie = destroyResponse.headers.get("Set-Cookie");
    expect(clearCookie).toInclude("Max-Age=0");

    // Subsequent get should return null
    const getRequest = new Request("http://localhost/", {
      headers: { Cookie: cookieValue },
    });
    const data = await session.get(getRequest);
    expect(data).toBeNull();
  });
});
