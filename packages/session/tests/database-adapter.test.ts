import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, it } from "bun:test";

import { createDb } from "@fast/core/server";

import { createSession } from "../src/create-session";

// ---------------------------------------------------------------------------
// Task 3: Database adapter
// ---------------------------------------------------------------------------

const SECRET = "a".repeat(32);

// The adapter creates its own sessions table on first use, so an in-memory
// bun:sqlite Database needs no migration.
let session: ReturnType<typeof createSession>;

beforeEach(() => {
  session = createSession({
    adapter: "database",
    secret: SECRET,
    db: new Database(":memory:"),
  });
});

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

// ---------------------------------------------------------------------------
// PRD-108: the adapter takes a bun:sqlite Database or the handle from createDb
// ---------------------------------------------------------------------------
describe("database adapter: accepted db handles", () => {
  async function roundTrip(db: Database | ReturnType<typeof createDb>): Promise<unknown> {
    const store = createSession({ adapter: "database", secret: SECRET, db });
    const response = new Response("ok");
    await store.set(response, { userId: "handle-u1" });
    const cookieValue = (response.headers.get("Set-Cookie") ?? "").split(";")[0];
    const data = await store.get(
      new Request("http://localhost/", { headers: { Cookie: cookieValue } }),
    );
    return data?.userId;
  }

  it("a bun:sqlite Database, stores the session in fast_sessions", async () => {
    const db = new Database(":memory:");
    expect(await roundTrip(db)).toBe("handle-u1");
    const row = db.query("SELECT COUNT(*) AS n FROM fast_sessions").get() as { n: number };
    expect(row.n).toBe(1);
  });

  it("the createDb handle, stores the session in its database", async () => {
    const handle = createDb({ url: ":memory:" });
    expect(await roundTrip(handle)).toBe("handle-u1");
    const row = handle._db.query("SELECT COUNT(*) AS n FROM fast_sessions").get() as {
      n: number;
    };
    expect(row.n).toBe(1);
  });

  it("no db, throws a message naming both accepted handles", () => {
    expect(() => createSession({ adapter: "database", secret: SECRET })).toThrow(
      /bun:sqlite Database or the handle from createDb/,
    );
  });

  it("a value that is neither, throws", () => {
    expect(() =>
      // oxlint-disable-next-line typescript/no-explicit-any -- deliberately wrong handle
      createSession({ adapter: "database", secret: SECRET, db: { $client: {} } as any }),
    ).toThrow(/bun:sqlite Database or the handle from createDb/);
  });

  it("a non-object value, such as a connection string, throws the same message", () => {
    expect(() =>
      // oxlint-disable-next-line typescript/no-explicit-any -- deliberately wrong handle
      createSession({ adapter: "database", secret: SECRET, db: "app.db" as any }),
    ).toThrow(/bun:sqlite Database or the handle from createDb/);
  });
});
