// PRD-36.5 — Public API import-audit.
//
// Asserts every documented symbol is importable from its documented public path
// (exercising the package.json `exports` map), and that the client entry's build
// graph contains no server-only modules (no bun:sqlite / node:async_hooks leak).

import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import * as core from "@fast/core";
import * as client from "@fast/core/client";
import * as server from "@fast/core/server";

// ---------------------------------------------------------------------------
// Step 1: @fast/core main surface
// ---------------------------------------------------------------------------
describe("@fast/core: public exports", () => {
  const REQUIRED = [
    "state",
    "store",
    "compute",
    "query",
    "form",
    "Show",
    "For",
    "Switch",
    "Match",
    "ErrorBoundary",
    "Portal",
    "PortalTarget",
    "Lazy",
    "Dynamic",
    "Outlet",
    "Fast",
    "trustedHtml",
    "sanitizeHtml",
  ] as const;

  for (const name of REQUIRED) {
    it(`exports ${name}`, () => {
      expect((core as Record<string, unknown>)[name]).toBeDefined();
    });
  }
});

// ---------------------------------------------------------------------------
// Step 2: @fast/core/server surface
// ---------------------------------------------------------------------------
describe("@fast/core/server: public exports", () => {
  // createSession / createAuth intentionally live in @fast/session / @fast/auth
  // (re-exporting them through core would create a core→auth→core cycle).
  const REQUIRED = ["renderToString", "createDb", "Fast", "cors", "compose"] as const;

  for (const name of REQUIRED) {
    it(`exports ${name}`, () => {
      expect((server as Record<string, unknown>)[name]).toBeDefined();
    });
  }

  it("exposes Fast.server context utilities", () => {
    expect(server.Fast).toBeDefined();
    // Fast is the server-context accessor object.
    expect(typeof server.Fast).toBe("object");
  });
});

// ---------------------------------------------------------------------------
// Step 3: @fast/core/client surface
// ---------------------------------------------------------------------------
describe("@fast/core/client: public exports", () => {
  const REQUIRED = [
    "hydrateApp",
    "mountApp",
    "live",
    "channel",
    "navigate",
    "sanitizeHtml",
  ] as const;

  for (const name of REQUIRED) {
    it(`exports ${name} as a function`, () => {
      expect(typeof (client as Record<string, unknown>)[name]).toBe("function");
    });
  }
});

// ---------------------------------------------------------------------------
// Step 5: server-only code must not bundle into the client build
// ---------------------------------------------------------------------------
describe("client build: no server-only leakage", () => {
  it("builds @fast/core/client for the browser without server-only modules", async () => {
    const clientEntry = join(import.meta.dir, "..", "..", "src", "client.ts");
    const result = await Bun.build({
      entrypoints: [clientEntry],
      target: "browser",
      format: "esm",
    });

    expect(result.success).toBe(true);

    const code = (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
    // None of these server-only host modules may appear in a client bundle.
    expect(code).not.toContain("bun:sqlite");
    expect(code).not.toContain("node:async_hooks");
  });

  // The main barrel is what a user gets from `import { state } from "@fast/core"`.
  // It used to re-export ./db, which made every browser build of it fail outright
  // on the bun:sqlite import. Database helpers live on @fast/core/server instead.
  it("builds the @fast/core barrel for the browser without server-only modules", async () => {
    const barrelEntry = join(import.meta.dir, "..", "..", "src", "index.ts");
    const result = await Bun.build({
      entrypoints: [barrelEntry],
      target: "browser",
      format: "esm",
    });

    expect(result.success).toBe(true);

    const code = (await Promise.all(result.outputs.map((o) => o.text()))).join("\n");
    expect(code).not.toContain("bun:sqlite");
    expect(code).not.toContain("node:async_hooks");
    // The route scanner parses with oxc and must never reach a browser bundle.
    expect(code).not.toContain("oxc-parser");
  });
});
