import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { clientAddress, hit, sweepLimits } from "../../server/limits.server";
import { db } from "../helpers/db";

const minute = { limit: 3, windowMs: 60_000 };
const day = { limit: 2, windowMs: 86_400_000 };

describe("hit()", () => {
  it("allows up to the limit in the window, then says when to come back", () => {
    const t0 = 1_000_000;
    expect(hit("a", minute, t0).allowed).toBe(true);
    expect(hit("a", minute, t0 + 1_000).allowed).toBe(true);
    expect(hit("a", minute, t0 + 2_000).allowed).toBe(true);
    const refused = hit("a", minute, t0 + 10_000);
    expect(refused).toEqual({ allowed: false, retryAfter: 50 });
    expect(hit("a", minute, t0 + 60_001).allowed).toBe(true);
  });

  it("keys are counted apart", () => {
    const t0 = 2_000_000;
    for (let i = 0; i < 3; i++) hit("b", minute, t0);
    expect(hit("b", minute, t0).allowed).toBe(false);
    expect(hit("c", minute, t0).allowed).toBe(true);
  });

  it("a short window's cleanup never drops a long window's hits", () => {
    const t0 = 3_000_000;
    hit("raise", day, t0);
    hit("raise", day, t0 + 1);
    hit("other", minute, t0 + 5 * 60_000);
    expect(hit("raise", day, t0 + 10 * 60_000).allowed).toBe(false);
  });
});

describe("sweepLimits()", () => {
  it("removes rows older than the longest window", () => {
    hit("old", minute, 0);
    hit("fresh", minute, 200_000_000);
    sweepLimits(200_000_000);
    const keys = (
      db._db.query("SELECT key FROM rate_hits WHERE key IN ('old', 'fresh')").all() as {
        key: string;
      }[]
    ).map((row) => row.key);
    expect(keys).toEqual(["fresh"]);
  });
});

describe("clientAddress()", () => {
  const request = (forwarded?: string): Request =>
    new Request("http://localhost/", {
      headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded },
    });

  it("ignores X-Forwarded-For unless proxies are trusted, since a client can write it", () => {
    expect(clientAddress(request("1.1.1.1"), {})).toBe("direct");
  });

  it("with one trusted proxy, takes the address that proxy appended, not the client's claim", () => {
    const env = { RAIL_TRUSTED_PROXY_HOPS: "1" };
    expect(clientAddress(request("6.6.6.6, 203.0.113.9"), env)).toBe("203.0.113.9");
    expect(clientAddress(request("203.0.113.9"), env)).toBe("203.0.113.9");
    expect(clientAddress(request(), env)).toBe("direct");
  });
});
