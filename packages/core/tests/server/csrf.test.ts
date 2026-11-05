// PRD-78 FR4 follow-ups: which requests need a token, where it may come from, the cookie
// name per mode, refusing before the body is read, and session binding per adapter.

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";

import { createSession } from "../../../session/src";
import { createRequestContext } from "../../src/rpc/context";
import { serverStorage } from "../../src/server/context";
import {
  _csrfIssued,
  _responseSetCookies,
  _runWithResponseCookies,
  _setCookieHeaders,
  type ResponseCookies,
} from "../../src/server/cookie";
import {
  _csrfCookieName,
  _hasValidCsrfToken,
  _needsCsrfCheck,
  CSRF_HEADER,
  csrfToken,
} from "../../src/server/csrf";
import { _runPrebuild } from "../../src/ssr/prebuild";

const SECRET = "a-session-secret-of-at-least-thirty-two-characters";
const environment = Bun.env.NODE_ENV;
afterEach(() => {
  Bun.env.NODE_ENV = environment;
});

function request(
  method: string,
  headers: Record<string, string> = {},
  body?: BodyInit,
  url = "http://localhost/x",
): Request {
  return new Request(url, { method, headers, body });
}

/** Issues a token the way a page render would, for a request carrying `cookie`. */
function issue(cookie: string, url = "http://localhost/form"): { token: string; cookie: string } {
  const incoming = request("GET", cookie === "" ? {} : { cookie }, undefined, url);
  const context = createRequestContext(incoming);
  const token = serverStorage.run(context, () => csrfToken());
  const written = _setCookieHeaders(context.cookies)[0] ?? "";
  const pair = written.split(";")[0] ?? "";
  return { token, cookie: pair === "" ? cookie : [cookie, pair].filter(Boolean).join("; ") };
}

function form(token: string, cookie: string, url = "http://localhost/x"): Request {
  return request(
    "POST",
    { "content-type": "application/x-www-form-urlencoded", cookie },
    `_csrf=${token}`,
    url,
  );
}

// ---------------------------------------------------------------------------
// Which requests are checked
// ---------------------------------------------------------------------------

describe("_needsCsrfCheck(): every unsafe method, and a body a cross-site page can send", () => {
  it("POST, PUT, PATCH and DELETE with a form, multipart, text/plain or no Content-Type", () => {
    const types = [
      "application/x-www-form-urlencoded",
      "Application/X-WWW-Form-Urlencoded; charset=UTF-8",
      "multipart/form-data; boundary=x",
      "TEXT/PLAIN;charset=utf-8",
      " text/plain ",
    ];
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const type of types) {
        const typed = request(method, { "content-type": type, "content-length": "5" });
        expect(_needsCsrfCheck(typed)).toBe(true);
      }
      expect(_needsCsrfCheck(request(method, { "content-length": "5" }))).toBe(true);
      expect(_needsCsrfCheck(request(method, { "transfer-encoding": "chunked" }))).toBe(true);
    }
  });

  it("POST always, with or without a body; PUT, PATCH and DELETE only with one (decision 1b)", () => {
    // A bodyless POST can still change something, and a cross-site page can send one.
    expect(_needsCsrfCheck(request("POST"))).toBe(true);
    expect(_needsCsrfCheck(request("POST", { "content-length": "0" }))).toBe(true);
    // Those methods cannot be sent cross-site without a preflight; bodyless, nothing is forged.
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect(_needsCsrfCheck(request(method))).toBe(false);
      expect(_needsCsrfCheck(request(method, { "content-length": "0" }))).toBe(false);
      expect(_needsCsrfCheck(request(method, { "content-length": "" }))).toBe(false);
    }
  });

  it("not JSON, and not GET, HEAD or OPTIONS", () => {
    for (const type of ["application/json", "Application/JSON; charset=utf-8", "text/json"]) {
      expect(_needsCsrfCheck(request("POST", { "content-type": type }))).toBe(false);
    }
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(_needsCsrfCheck(request(method))).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// The cookie, per mode
// ---------------------------------------------------------------------------

describe("csrfToken(): the cookie it sets", () => {
  it("production: __Host-fast-csrf, Secure", () => {
    Bun.env.NODE_ENV = "production";
    const { cookie, token } = issue("");
    expect(cookie).toBe(`__Host-fast-csrf=${token}`);
    expect(_csrfCookieName(request("POST"))).toBe("__Host-fast-csrf");
  });

  it("development over http: fast-csrf without Secure, which Safari keeps on localhost", () => {
    Bun.env.NODE_ENV = "development";
    const incoming = request("GET");
    const context = createRequestContext(incoming);
    const token = serverStorage.run(context, () => csrfToken());
    expect(_setCookieHeaders(context.cookies)).toEqual([
      `fast-csrf=${token}; Path=/; HttpOnly; SameSite=Lax`,
    ]);
    expect(_csrfCookieName(incoming)).toBe("fast-csrf");
  });

  it("development over https: __Host-fast-csrf", () => {
    Bun.env.NODE_ENV = "development";
    expect(_csrfCookieName(request("POST", {}, undefined, "https://localhost/x"))).toBe(
      "__Host-fast-csrf",
    );
  });

  it("a token issued in one mode is not read under the other name", async () => {
    Bun.env.NODE_ENV = "development";
    const { token } = issue("");
    Bun.env.NODE_ENV = "production";
    expect(await _hasValidCsrfToken(form(token, `fast-csrf=${token}`))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Where the token comes from, and what is read first
// ---------------------------------------------------------------------------

describe("_hasValidCsrfToken(): the check", () => {
  it("the form field, or the X-Fast-Csrf header for a request with no form body", async () => {
    Bun.env.NODE_ENV = "production";
    const { token, cookie } = issue("");
    expect(await _hasValidCsrfToken(form(token, cookie))).toBe(true);
    const header = request("DELETE", { cookie, [CSRF_HEADER]: token });
    expect(await _hasValidCsrfToken(header)).toBe(true);
    expect(await _hasValidCsrfToken(request("DELETE", { cookie }))).toBe(false);
    expect(await _hasValidCsrfToken(request("DELETE", { cookie, [CSRF_HEADER]: "x" }))).toBe(false);
  });

  it("no cookie, or one of the wrong shape: refused without reading the body", async () => {
    Bun.env.NODE_ENV = "production";
    const { token } = issue("");
    let pulled = 0;
    const body = (): ReadableStream<Uint8Array> =>
      new ReadableStream(
        {
          pull(controller) {
            pulled += 1;
            controller.enqueue(new TextEncoder().encode(`_csrf=${token}`));
            controller.close();
          },
        },
        // Nothing is pulled until someone reads.
        { highWaterMark: 0 },
      );
    for (const cookie of ["", "__Host-fast-csrf=short", `__Host-fast-csrf=${token}!`]) {
      const upload = new Request("http://localhost/x", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=b", cookie },
        body: body(),
        // @ts-expect-error Bun takes duplex for a streamed body; the DOM type does not list it.
        duplex: "half",
      });
      expect(await _hasValidCsrfToken(upload)).toBe(false);
      expect(upload.bodyUsed).toBe(false);
    }
    expect(pulled).toBe(0);
  });

  it("a token from another cookie jar is refused", async () => {
    Bun.env.NODE_ENV = "production";
    const mine = issue("");
    const theirs = issue("");
    expect(await _hasValidCsrfToken(form(theirs.token, mine.cookie))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Session binding: the database adapter only (decision 1b)
// ---------------------------------------------------------------------------

async function sessionCookie(adapter: "database" | "cookie", data: Record<string, unknown>) {
  const session = createSession({
    adapter,
    secret: SECRET,
    ...(adapter === "database" ? { db: new Database(":memory:") } : {}),
  });
  const response = new Response(null);
  await session.set(response, data);
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

describe("csrfToken(): bound to the session with the database adapter only", () => {
  it("database adapter: the token passes under its session and fails under another", async () => {
    Bun.env.NODE_ENV = "production";
    const first = await sessionCookie("database", { user: "ada" });
    const second = await sessionCookie("database", { user: "mallory" });
    const issued = issue(first);
    expect(issued.token).toContain(".");
    const csrf = issued.cookie.slice(first.length + 2);
    expect(await _hasValidCsrfToken(form(issued.token, `${first}; ${csrf}`))).toBe(true);
    expect(await _hasValidCsrfToken(form(issued.token, `${second}; ${csrf}`))).toBe(false);
    expect(await _hasValidCsrfToken(form(issued.token, csrf))).toBe(false);
  });

  it("cookie adapter: unbound, so an open form survives the session cookie being rewritten", async () => {
    Bun.env.NODE_ENV = "production";
    const before = await sessionCookie("cookie", { user: "ada", visits: 1 });
    const after = await sessionCookie("cookie", { user: "ada", visits: 2 });
    expect(before).not.toBe(after);
    const issued = issue(before);
    expect(issued.token).not.toContain(".");
    const csrf = issued.cookie.slice(before.length + 2);
    expect(await _hasValidCsrfToken(form(issued.token, `${after}; ${csrf}`))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// PRD-143: a response that carries the token is never compressed (BREACH)
// ---------------------------------------------------------------------------

describe("csrfToken(): flags the request it answers", () => {
  function answered(cookie: string): ResponseCookies {
    const incoming = request("GET", cookie === "" ? {} : { cookie });
    const box: ResponseCookies = { request: incoming, jar: undefined };
    _runWithResponseCookies(box, () => {
      serverStorage.run(createRequestContext(incoming), () => csrfToken());
    });
    return box;
  }

  it("a fresh token: the request is flagged", () => {
    expect(_csrfIssued(answered(""))).toBe(true);
  });

  it("the visitor's existing token: still flagged, though no cookie is written", () => {
    const { cookie } = issue("");
    const box = answered(cookie);
    expect(_responseSetCookies(box)).toEqual([]);
    expect(_csrfIssued(box)).toBe(true);
  });

  it("a pre-built render (fast build, buildStaticPages): refused, never baked into a file", () => {
    const incoming = request("GET");
    expect(() =>
      _runPrebuild(() => serverStorage.run(createRequestContext(incoming), () => csrfToken())),
    ).toThrow(expect.objectContaining({ code: "CSRF_PREBUILT" }));
  });

  it("a request that never asked for a token: not flagged", () => {
    const box: ResponseCookies = { request: request("GET"), jar: undefined };
    _runWithResponseCookies(box, () => undefined);
    expect(_csrfIssued(box)).toBe(false);
  });
});
