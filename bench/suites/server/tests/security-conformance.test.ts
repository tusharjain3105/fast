import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
  BODY_LIMIT,
  checkSecurityConformance,
  COMMON_SECURITY_HEADERS,
  headerDifferences,
  PAGE_POLICY,
  pageNonces,
  policyNonce,
  securityHeadersOf,
} from "../src/security-conformance";

// ---------------------------------------------------------------------------
// PRD-153 task 5: the security conformance of the "equal security" comparison
// ---------------------------------------------------------------------------

describe("security conformance: reading headers and nonces", () => {
  it("keeps only security headers, the policy's nonces written as N", () => {
    const headers = new Headers({
      "content-type": "text/html",
      "x-content-type-options": "nosniff",
      "content-security-policy": "script-src 'nonce-abc=' 'self'; style-src 'nonce-abc='",
      "x-frame-options": "DENY",
    });
    expect(securityHeadersOf(headers)).toEqual({
      "x-content-type-options": "nosniff",
      "content-security-policy": "script-src 'nonce-N' 'self'; style-src 'nonce-N'",
      "x-frame-options": "DENY",
    });
  });

  it("names a missing header, an extra one and a different value", () => {
    expect(
      headerDifferences(
        "GET /json",
        { "x-frame-options": "DENY", "referrer-policy": "no-referrer" },
        {
          "referrer-policy": "strict-origin-when-cross-origin",
          "x-content-type-options": "nosniff",
        },
      ).sort(),
    ).toEqual([
      'GET /json: no x-content-type-options (Fast sends "nosniff")',
      'GET /json: referrer-policy is "no-referrer", Fast\'s is "strict-origin-when-cross-origin"',
      "GET /json: sends x-frame-options, which Fast does not",
    ]);
    expect(headerDifferences("r", { ...COMMON_SECURITY_HEADERS }, COMMON_SECURITY_HEADERS)).toEqual(
      [],
    );
  });

  it("reads one nonce from a policy, none from two different ones", () => {
    expect(policyNonce("script-src 'nonce-a'; style-src 'nonce-a'")).toBe("a");
    expect(policyNonce("script-src 'nonce-a'; style-src 'nonce-b'")).toBeNull();
    expect(policyNonce(null)).toBeNull();
    expect(pageNonces('<style nonce="x"></style><script nonce="y"></script>')).toEqual(["x", "y"]);
  });
});

/** A server doing Fast's security work, with switches to drop one piece at a time. */
function secureServer(drop: Set<string>): ReturnType<typeof Bun.serve> {
  const common = { ...COMMON_SECURITY_HEADERS };
  if (drop.has("header")) delete common["permissions-policy"];
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/ssr") {
        const nonce = drop.has("fresh-nonce") ? "same" : crypto.randomUUID();
        return new Response(`<style nonce="${nonce}"></style><script nonce="${nonce}"></script>`, {
          headers: {
            ...common,
            "content-type": "text/html",
            "content-security-policy": PAGE_POLICY.replaceAll("nonce-N", `nonce-${nonce}`),
          },
        });
      }
      if (request.method !== "POST") return Response.json({ ok: true }, { headers: common });
      const type = request.headers.get("content-type") ?? "";
      if (!drop.has("csrf") && !type.startsWith("application/json")) {
        return new Response("no token", { status: 403, headers: common });
      }
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > BODY_LIMIT) return new Response("too large", { status: 413 });
      const text = await request.text();
      if (!drop.has("chunked") && text.length > BODY_LIMIT) {
        return new Response("too large", { status: 413 });
      }
      if (!drop.has("guard") && /"(?:__proto__|constructor|prototype)"/.test(text)) {
        return new Response("bad", { status: 400 });
      }
      return new Response(text, { headers: common });
    },
  });
}

describe("security conformance: on the wire", () => {
  const servers = new Map<string, ReturnType<typeof Bun.serve>>();
  beforeAll(() => {
    for (const piece of ["", "header", "fresh-nonce", "csrf", "chunked", "guard"]) {
      servers.set(piece, secureServer(new Set(piece === "" ? [] : [piece])));
    }
  });
  afterAll(() => {
    for (const server of servers.values()) server.stop(true);
  });
  const url = (piece: string): string => `http://127.0.0.1:${servers.get(piece)?.port}`;

  it("a server doing all of Fast's security work passes", async () => {
    expect(await checkSecurityConformance(url(""))).toEqual([]);
  });

  it("each missing piece is named", async () => {
    expect(await checkSecurityConformance(url("header"))).toContain(
      'GET /json: no permissions-policy (Fast sends "camera=(), microphone=(), geolocation=(), payment=()")',
    );
    expect(await checkSecurityConformance(url("fresh-nonce"))).toEqual([
      "GET /ssr: the same nonce on two page loads",
    ]);
    expect(await checkSecurityConformance(url("csrf"))).toEqual([
      "POST /echo cross-site as application/x-www-form-urlencoded: 200, not 403",
      "POST /echo cross-site as text/plain: 200, not 403",
    ]);
    expect(await checkSecurityConformance(url("chunked"))).toEqual([
      `POST /echo over ${BODY_LIMIT} bytes chunked: 200, not 413`,
    ]);
    expect(await checkSecurityConformance(url("guard"))).toEqual([
      'POST /echo {"__proto__":{"admin":true}}: 200, not 400',
      'POST /echo {"constructor":{"prototype":{}}}: 200, not 400',
    ]);
  });
});
