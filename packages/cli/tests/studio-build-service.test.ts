// PRD-154 step 4: the build service's pure parts: where each step shows on the build screen,
// what Claude left for the person, the "Try these" links, and a build read back after Studio
// stopped mid-way.

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BUILD_FILE,
  claudeLeftovers,
  loadBuild,
  sectionOf,
  tryTheseFor,
} from "../src/studio/build-service";
import type { BuildSpec } from "../src/studio/build-spec";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("build-service: sections", () => {
  it("sectionOf: Fast tools by what they build, Claude's writes by where they land", () => {
    expect(sectionOf("create_entity", "fast", null)).toBe("data");
    expect(sectionOf("add_auth", "fast", null)).toBe("auth");
    expect(sectionOf("add_deploy", "fast", null)).toBe("config");
    expect(sectionOf("add_route", "fast", null)).toBe("pages");
    expect(sectionOf("add_flow", "fast", null)).toBe("domain");
    expect(sectionOf("list_routes", "fast", null)).toBeNull();
    expect(sectionOf("Bash", "claude", null, "bun run check")).toBe("checks");
    // A command a turn may not run is not a build step; it shows with the refused calls.
    expect(sectionOf("Bash", "claude", null, "ls node_modules")).toBeNull();
    expect(sectionOf("Read", "claude", "routes/index.tsx")).toBeNull();
    expect(sectionOf("Write", "claude", "fast.config.ts")).toBe("config");
    expect(sectionOf("Edit", "claude", "db/index.ts")).toBe("data");
    expect(sectionOf("Write", "claude", "routes/login.tsx")).toBe("auth");
    expect(sectionOf("Write", "claude", "routes/admin/_middleware.ts")).toBe("auth");
    expect(sectionOf("Write", "claude", "tests/session.test.ts")).toBe("checks");
    expect(sectionOf("Write", "claude", "routes/todos/index.tsx")).toBe("pages");
    expect(sectionOf("Write", "claude", "server/bids.server.ts")).toBe("domain");
  });

  it("claudeLeftovers: the lines after Left for you, bullets and numbers stripped", () => {
    const text =
      "Built it.\n\nLeft for you:\n- Fees are a 0% placeholder.\n2. Add a Stripe key.\n\n* Pick a theme";
    expect(claudeLeftovers(text)).toEqual([
      "Fees are a 0% placeholder.",
      "Add a Stripe key.",
      "Pick a theme",
    ]);
    expect(claudeLeftovers("Built it, nothing left.")).toEqual([]);
  });
});

describe("build-service: Try these", () => {
  const spec = {
    auth: true,
    roles: ["buyer", "seller"],
    routes: [
      {
        path: "/listings/[id]",
        kind: "page",
        surface: "public",
        purpose: "One listing, bid on it",
      },
      { path: "/sell", kind: "page", surface: "app", purpose: "List an item" },
    ],
    flows: [
      { name: "Bid on a listing", purpose: "A buyer bids", steps: ["Open a listing", "Bid"] },
      { name: "List an item", purpose: "A seller lists something", steps: ["Fill in", "Publish"] },
      { name: "Browse", purpose: "Look around", steps: ["Scroll"] },
    ],
  } as unknown as BuildSpec;

  it("tryTheseFor: the best matching page per flow, as the role it names, with a seeded id", () => {
    expect(tryTheseFor(spec, ["/", "/listings/[id]", "/sell"], { listings: "4" })).toEqual([
      { label: "Bid on a listing as buyer", path: "/listings/4", role: "buyer" },
      { label: "List an item as seller", path: "/sell", role: "seller" },
      { label: "Browse", path: "/", role: null },
    ]);
  });
});

describe("build-service: the saved build", () => {
  it("loadBuild: a build Studio stopped in the middle of reads back as what was built", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-build-state-")));
    dirs.push(root);
    mkdirSync(join(root, ".fast", "studio"), { recursive: true });
    const saved = {
      version: 1,
      phase: "building",
      branch: { branch: "studio/build-abcdef", base: "main", baseSha: "x".repeat(40) },
      lines: [{ id: "1", section: "data", label: "Claude", text: "db", ok: null, files: [] }],
      error: null,
    };
    writeFileSync(join(root, BUILD_FILE), JSON.stringify(saved));
    const state = loadBuild(root);
    expect(state?.phase).toBe("review");
    expect(state?.error).toContain("Studio stopped while it was building");
    expect(state?.lines[0]?.ok).toBe(false);
    writeFileSync(join(root, BUILD_FILE), JSON.stringify({ ...saved, branch: null }));
    expect(loadBuild(root)?.phase).toBe("failed");
    writeFileSync(join(root, BUILD_FILE), "not json");
    expect(loadBuild(root)).toBeNull();
  });
});
