import { afterEach, describe, expect, it } from "bun:test";

import {
  _setCookieHeaders,
  createCookieAPI,
  createCookieAPIFromHeader,
  createElysiaCookieAPI,
  parseCookieHeader,
} from "../../src/server/cookie";

// ---------------------------------------------------------------------------
// Task 1: parseCookieHeader — parse a Cookie header string
// ---------------------------------------------------------------------------
describe("parseCookieHeader: parsing", () => {
  it("returns empty object for empty string", () => {
    expect(parseCookieHeader("")).toEqual({});
  });

  it("parses a single name=value pair", () => {
    expect(parseCookieHeader("theme=dark")).toEqual({ theme: "dark" });
  });

  it("parses multiple cookies separated by semicolons", () => {
    expect(parseCookieHeader("a=1; b=2; c=3")).toEqual({ a: "1", b: "2", c: "3" });
  });

  it("decodes URL-encoded values", () => {
    const result = parseCookieHeader("msg=hello%20world");
    expect(result.msg).toBe("hello world");
  });

  it("handles = signs inside values (only splits on first =)", () => {
    const result = parseCookieHeader("token=abc=def=ghi");
    expect(result.token).toBe("abc=def=ghi");
  });

  it("trims whitespace around names and values", () => {
    expect(parseCookieHeader("  x  =  1  ")).toEqual({ x: "1" });
  });
});

// ---------------------------------------------------------------------------
// Task 1: createCookieAPI — in-memory CookieAPI for SSR
// ---------------------------------------------------------------------------
describe("createCookieAPI: get/set/delete", () => {
  it("get returns undefined for a missing cookie", () => {
    const api = createCookieAPI();
    expect(api.get("theme")).toBeUndefined();
  });

  it("get returns the initial value provided at construction", () => {
    const api = createCookieAPI({ theme: "dark", lang: "en" });
    expect(api.get("theme")).toBe("dark");
    expect(api.get("lang")).toBe("en");
  });

  it("set stores a new cookie value", () => {
    const api = createCookieAPI();
    api.set("theme", "light");
    expect(api.get("theme")).toBe("light");
  });

  it("set overwrites an existing cookie value", () => {
    const api = createCookieAPI({ theme: "dark" });
    api.set("theme", "light");
    expect(api.get("theme")).toBe("light");
  });

  it("delete makes the cookie inaccessible via get", () => {
    const api = createCookieAPI({ theme: "dark" });
    api.delete("theme");
    // After deletion the cookie should not return the original value
    // (internally set to Max-Age=0 with empty string)
    expect(api.get("theme")).toBe("");
  });

  it("delete on non-existent cookie does not throw", () => {
    const api = createCookieAPI();
    expect(() => api.delete("nonexistent")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 1: createCookieAPIFromHeader — construct from Cookie request header
// ---------------------------------------------------------------------------
describe("createCookieAPIFromHeader: round-trip", () => {
  it("parses cookies from header string and makes them readable", () => {
    const api = createCookieAPIFromHeader("session=xyz123; theme=dark");
    expect(api.get("session")).toBe("xyz123");
    expect(api.get("theme")).toBe("dark");
  });

  it("empty header produces empty CookieAPI", () => {
    const api = createCookieAPIFromHeader("");
    expect(api.get("anything")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Task 1: createElysiaCookieAPI — wraps Elysia's native cookie jar
// ---------------------------------------------------------------------------
describe("createElysiaCookieAPI: Elysia jar wrapper", () => {
  it("get reads .value from cookie jar entry", () => {
    const jar = { theme: { value: "dark", remove: () => {} } };
    const api = createElysiaCookieAPI(jar);
    expect(api.get("theme")).toBe("dark");
  });

  it("get returns undefined for missing jar entry", () => {
    const jar = {};
    const api = createElysiaCookieAPI(jar);
    expect(api.get("theme")).toBeUndefined();
  });

  it("set updates .value on an existing jar entry", () => {
    const jar = { theme: { value: "light", remove: () => {} } };
    const api = createElysiaCookieAPI(jar);
    api.set("theme", "dark");
    expect(jar.theme.value).toBe("dark");
  });

  it("set with maxAge writes maxAge to jar entry", () => {
    const jar = { session: { value: "", remove: () => {} } };
    const api = createElysiaCookieAPI(jar);
    api.set("session", "abc", { maxAge: 86400, httpOnly: true });
    expect((jar.session as Record<string, unknown>).maxAge).toBe(86400);
    expect((jar.session as Record<string, unknown>).httpOnly).toBe(true);
  });

  it("delete calls .remove() on the jar entry", () => {
    let removeCalled = false;
    const jar = {
      session: {
        value: "x",
        remove: () => {
          removeCalled = true;
        },
      },
    };
    const api = createElysiaCookieAPI(jar);
    api.delete("session");
    expect(removeCalled).toBe(true);
  });

  it("delete on missing jar entry does not throw", () => {
    const jar = {};
    const api = createElysiaCookieAPI(jar);
    expect(() => api.delete("missing")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// PRD-78 task 3: HttpOnly, SameSite=Lax, and Secure in production by default
// ---------------------------------------------------------------------------
describe("cookies.set(): the default attributes", () => {
  const environment = Bun.env.NODE_ENV;
  afterEach(() => {
    Bun.env.NODE_ENV = environment;
  });

  it("development: HttpOnly and SameSite=Lax, no Secure", () => {
    Bun.env.NODE_ENV = "development";
    const api = createCookieAPI();
    api.set("x", "y");
    expect(_setCookieHeaders(api)).toEqual(["x=y; Path=/; HttpOnly; SameSite=Lax"]);
  });

  it("production: HttpOnly, Secure and SameSite=Lax", () => {
    Bun.env.NODE_ENV = "production";
    const api = createCookieAPI();
    api.set("x", "y");
    expect(_setCookieHeaders(api)).toEqual(["x=y; Path=/; HttpOnly; Secure; SameSite=Lax"]);
  });

  it("explicit options win over each default", () => {
    Bun.env.NODE_ENV = "production";
    const api = createCookieAPI();
    api.set("theme", "dark", { httpOnly: false, secure: false, sameSite: "strict" });
    api.set("embed", "1", { sameSite: "none", maxAge: 60, path: "/", domain: "example.com" });
    expect(_setCookieHeaders(api)).toEqual([
      "theme=dark; Path=/; SameSite=Strict",
      "embed=1; Max-Age=60; Domain=example.com; Path=/; HttpOnly; Secure; SameSite=None",
    ]);
  });

  it("Path=/ by default, so the cookie reaches every page; an explicit path wins", () => {
    Bun.env.NODE_ENV = "development";
    const api = createCookieAPI();
    api.set("a", "1", { path: "/admin" });
    api.delete("b");
    api.delete("c");
    expect(_setCookieHeaders(api)).toEqual([
      "a=1; Path=/admin; HttpOnly; SameSite=Lax",
      "b=; Max-Age=0; Path=/",
      "c=; Max-Age=0; Path=/",
    ]);
  });

  it("an option passed as undefined keeps its default", () => {
    Bun.env.NODE_ENV = "production";
    const api = createCookieAPI();
    api.set("x", "y", { secure: undefined, httpOnly: undefined, sameSite: undefined });
    expect(_setCookieHeaders(api)).toEqual(["x=y; Path=/; HttpOnly; Secure; SameSite=Lax"]);
    const jar = { a: { value: "" } } as Record<string, Record<string, unknown>>;
    createElysiaCookieAPI(jar).set("a", "1", { secure: undefined });
    expect(jar.a).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
  });

  it("only writes are sent, a value is encoded, and delete expires the cookie", () => {
    Bun.env.NODE_ENV = "development";
    const api = createCookieAPIFromHeader("kept=1; gone=2");
    api.set("note", "a b;c");
    api.delete("gone");
    expect(_setCookieHeaders(api)).toEqual([
      "note=a%20b%3Bc; Path=/; HttpOnly; SameSite=Lax",
      "gone=; Max-Age=0; Path=/",
    ]);
  });

  it("the Elysia jar gets the same defaults, and explicit options win", () => {
    Bun.env.NODE_ENV = "production";
    const jar = { a: { value: "" }, b: { value: "" } } as Record<string, Record<string, unknown>>;
    const api = createElysiaCookieAPI(jar);
    api.set("a", "1");
    api.set("b", "2", { httpOnly: false });
    expect(jar.a).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
    expect(jar.b).toMatchObject({ httpOnly: false, secure: true, sameSite: "lax" });
  });
});

// ---------------------------------------------------------------------------
// PRD-153: the request's jar parsed straight into its store
// ---------------------------------------------------------------------------

describe("createCookieAPIFromHeader(): the jar parseCookieHeader would give", () => {
  const headers = [
    "",
    "sid=abc",
    "a=1; b=2;c=3",
    "a=first; a=second",
    "enc=a%20b%3Bc; bad=%E0%A4%A; plain=x%",
    "__proto__=x; constructor=y; toString=z; 1=one; 0=zero",
    "  spaced  =  v  ; =novalue; noequals; tok=a=b=c",
  ];
  const names = ["", "sid", "a", "b", "c", "enc", "bad", "plain", "__proto__", "constructor"];
  const more = ["toString", "1", "0", "spaced", "noequals", "tok", "missing"];

  it("reads every name as a jar over parseCookieHeader's record does", () => {
    for (const header of headers) {
      const direct = createCookieAPIFromHeader(header);
      const viaRecord = createCookieAPI(parseCookieHeader(header));
      for (const name of [...names, ...more]) {
        expect(direct.get(name)).toBe(viaRecord.get(name));
      }
    }
  });

  it("stages nothing until a write, then each write in order", () => {
    const jar = createCookieAPIFromHeader("a=1");
    expect(_setCookieHeaders(jar)).toEqual([]);
    jar.set("b", "2", { secure: false });
    jar.delete("a");
    expect(_setCookieHeaders(jar)).toEqual([
      "b=2; Path=/; HttpOnly; SameSite=Lax",
      "a=; Max-Age=0; Path=/",
    ]);
    expect(jar.get("b")).toBe("2");
    expect(jar.get("a")).toBe("");
  });
});
