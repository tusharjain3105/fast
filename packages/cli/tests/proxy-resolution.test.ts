import { expect, it } from "bun:test";

import { compileProxyTrust } from "../src/proxy-resolution";

const headers = new Headers({
  "x-forwarded-for": "192.0.2.12, 10.0.0.8",
  "x-forwarded-proto": "https",
});
it("keeps the direct peer and transport by default", () => {
  expect(compileProxyTrust(undefined)("127.0.0.1", "http", headers)).toEqual({
    ip: "127.0.0.1",
    protocol: "http",
  });
});
it("stops at the first untrusted peer from the right", () => {
  const resolve = compileProxyTrust(["loopback", "10.0.0.0/8"]);
  for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"])
    expect(resolve(peer, "http", headers)).toEqual({ ip: "192.0.2.12", protocol: "https" });
  expect(resolve("192.0.2.4", "http", headers)).toEqual({ ip: "192.0.2.4", protocol: "http" });
});
it("honors hop counts and IPv6 prefixes", () => {
  expect(compileProxyTrust(1)("::1", "http", headers).ip).toBe("10.0.0.8");
  expect(compileProxyTrust(2)("::1", "http", headers).ip).toBe("192.0.2.12");
  expect(compileProxyTrust(["2001:db8::/32"])("2001:db8::2", "http", headers).ip).toBe("10.0.0.8");
});
it("keeps transport when no forwarding metadata exists", () => {
  expect(compileProxyTrust("loopback")("::1", "https", new Headers())).toEqual({
    ip: "::1",
    protocol: "https",
  });
});
it("rejects invalid configuration on startup", () => {
  for (const value of [true, -1, 1.2, "any", ["192.0.2.0/33"], ["::1/129"], [1]])
    expect(() => compileProxyTrust(value)).toThrow("trustProxy");
});

it("resolves a real Bun listener's loopback peer", async () => {
  const resolve = compileProxyTrust("loopback");
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, listener) {
      const peer = listener.requestIP(request);
      if (!peer) return new Response(null, { status: 500 });
      return Response.json(resolve(peer.address, "http", request.headers));
    },
  });
  try {
    const result = await fetch(server.url, {
      headers: { "x-forwarded-for": "192.0.2.12", "x-forwarded-proto": "https" },
    });
    expect(await result.json()).toEqual({ ip: "192.0.2.12", protocol: "https" });
  } finally {
    server.stop(true);
  }
});
