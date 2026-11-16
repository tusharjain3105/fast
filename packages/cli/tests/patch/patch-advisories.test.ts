import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Advisory, AdvisoryFeed } from "../../../core/src/advisories/feed";
import {
  affectingAdvisories,
  driftWarnings,
  patchesAhead,
  planPatch,
  readInstalledFast,
} from "../../src/patch-advisories";

let dir = "";
afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: "FAST-1",
    severity: "critical",
    package: "@fast/core",
    affected: "<0.2.5",
    fixed: "0.2.5",
    ...overrides,
  };
}

function feed(advisories: Advisory[]): AdvisoryFeed {
  return {
    schema: 1,
    sequence: 2,
    issuedAt: "2026-11-16T00:00:00Z",
    expiresAt: "2099-01-01T00:00:00Z",
    revokedKeys: [],
    advisories,
  };
}

const INSTALLED = { "@fast/core": "0.2.3", "@fast/cli": "0.2.3" };

// ---------------------------------------------------------------------------
// Task 5: what the feed says about the app
// ---------------------------------------------------------------------------

describe("readInstalledFast(): the app's @fast/* at their installed versions", () => {
  it("reads every listed @fast/* from node_modules, looking up the tree", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-installed-"));
    const app = join(dir, "apps", "web");
    mkdirSync(join(app, "node_modules", "@fast", "core"), { recursive: true });
    mkdirSync(join(dir, "node_modules", "@fast", "cli"), { recursive: true });
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        dependencies: { "@fast/core": "^0.2.3", zod: "1" },
        devDependencies: { "@fast/cli": "0.2.3" },
      }),
    );
    writeFileSync(
      join(app, "node_modules", "@fast", "core", "package.json"),
      '{"version":"0.2.3"}',
    );
    writeFileSync(join(dir, "node_modules", "@fast", "cli", "package.json"), '{"version":"0.2.4"}');
    expect(readInstalledFast(app)).toEqual({ "@fast/core": "0.2.3", "@fast/cli": "0.2.4" });
  });
});

describe("affectingAdvisories() and planPatch()", () => {
  it("lists only advisories whose range holds an installed version without the fix", () => {
    const list = affectingAdvisories(
      feed([
        advisory(),
        advisory({ id: "FAST-2", affected: "<0.2.3", fixed: "0.2.3" }),
        advisory({ id: "FAST-3", package: "@fast/auth" }),
      ]),
      INSTALLED,
    );
    expect(list.map((entry) => entry.advisory.id)).toEqual(["FAST-1"]);
  });

  it("plans the lowest patch release that fixes them all, in the same major.minor", () => {
    const list = affectingAdvisories(
      feed([advisory(), advisory({ id: "FAST-2", affected: "<0.2.4", fixed: "0.2.4" })]),
      INSTALLED,
    );
    expect(planPatch(list, INSTALLED)).toMatchObject({ target: "0.2.5", blocked: [] });
  });

  it("never another minor or major: those are listed as blocked", () => {
    const list = affectingAdvisories(
      feed([advisory({ affected: "<0.3.1", fixed: "0.3.1" })]),
      INSTALLED,
    );
    const plan = planPatch(list, INSTALLED);
    expect(plan.target).toBeNull();
    expect(plan.blocked[0]?.reason).toContain("outside 0.2.x");
  });
});

describe("driftWarnings(): what fast dev and Studio say", () => {
  it("an advisory for the installed version, and a patch production ran that the lockfile lacks", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-drift-"));
    mkdirSync(join(dir, "0.2.4", "core"), { recursive: true });
    mkdirSync(join(dir, "0.2.2", "core"), { recursive: true });
    expect(patchesAhead(dir, INSTALLED)).toEqual([
      { name: "@fast/core", version: "0.2.4", installed: "0.2.3" },
    ]);
    expect(driftWarnings(feed([advisory()]), INSTALLED, dir)).toEqual([
      "@fast/core 0.2.3 has a critical advisory (FAST-1); run fast patch",
      "production ran a patched @fast/core 0.2.4 that the lockfile lacks (installs 0.2.3); run fast patch to make it permanent",
    ]);
    expect(driftWarnings(null, INSTALLED, join(dir, "missing"))).toEqual([]);
  });
});
