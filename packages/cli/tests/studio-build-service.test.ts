// PRD-154 step 4: the build service's pure parts: where each step shows on the build screen,
// what Claude left for the person, the "Try these" links, and a build read back after Studio
// stopped mid-way.

import { afterAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildFile,
  claudeLeftovers,
  loadBuild,
  sectionOf,
  tryTheseFor,
  validBuildBranch,
} from "../src/studio/build-service";
import type { BuildSpec } from "../src/studio/build-spec";
import { ensureStateDir, stateDir } from "../src/studio/state-dir";
import { mcpConfigFile, sessionFile } from "../src/studio/supervisor";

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
    const saved = {
      version: 1,
      phase: "building",
      branch: { branch: "studio/build-abcdef", base: "main", baseSha: "a".repeat(40) },
      lines: [{ id: "1", section: "data", label: "Claude", text: "db", ok: null, files: [] }],
      error: null,
    };
    writeFileSync(buildFile(root), JSON.stringify(saved));
    const state = loadBuild(root);
    expect(state?.phase).toBe("review");
    expect(state?.error).toContain("Studio stopped while it was building");
    expect(state?.lines[0]?.ok).toBe(false);
    writeFileSync(buildFile(root), JSON.stringify({ ...saved, branch: null }));
    expect(loadBuild(root)?.phase).toBe("failed");
    writeFileSync(buildFile(root), "not json");
    expect(loadBuild(root)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: Studio's state outside the app, and only what Studio would write
// ---------------------------------------------------------------------------

describe("build-service: state a turn cannot forge", () => {
  const good = { branch: "studio/build-abcdef", base: "main", baseSha: "a".repeat(40) };

  it("validBuildBranch: only Studio's own branch name, a real base branch and a full sha", () => {
    expect(validBuildBranch(good)).toBe(true);
    expect(validBuildBranch({ ...good, base: "feature/x-1" })).toBe(true);
    for (const bad of [
      { ...good, branch: "main" },
      { ...good, branch: "studio/build-abcdef --force" },
      { ...good, branch: "studio/build-xyz123" },
      { ...good, base: "-x" },
      { ...good, base: "--upload-pack=evil" },
      { ...good, base: "main..HEAD" },
      { ...good, base: "a b" },
      { ...good, base: "studio/build-123456" },
      { ...good, base: "" },
      { ...good, baseSha: "abc" },
      { ...good, baseSha: "HEAD" },
      { branch: good.branch, base: "main" },
      null,
      "studio/build-abcdef",
    ]) {
      expect(validBuildBranch(bad)).toBe(false);
    }
  });

  it("loadBuild: a build.json naming any other branch is dropped whole", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-build-state-")));
    dirs.push(root);
    const saved = { version: 1, phase: "review", branch: good, lines: [], error: null };
    writeFileSync(buildFile(root), JSON.stringify(saved));
    expect(loadBuild(root)?.branch).toEqual(good);
    writeFileSync(buildFile(root), JSON.stringify({ ...saved, branch: { ...good, base: "-x" } }));
    expect(loadBuild(root)).toBeNull();
  });

  it("moving .fast aside and planting .fast/studio changes nothing Studio reads or runs", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-build-rename-")));
    dirs.push(root);
    writeFileSync(join(root, "package.json"), "{}");
    const state = ensureStateDir(root);
    expect(state.startsWith(root)).toBe(false);
    expect(mcpConfigFile(root).startsWith(state)).toBe(true);
    expect(sessionFile(root).startsWith(state)).toBe(true);
    const saved = { version: 1, phase: "review", branch: good, lines: [], error: null };
    writeFileSync(buildFile(root), JSON.stringify(saved));
    // What a sandboxed command can do inside the app: rename .fast, then write a new one.
    mkdirSync(join(root, ".fast", "studio"), { recursive: true });
    renameSync(join(root, ".fast"), join(root, ".fast-old"));
    const planted = join(root, ".fast", "studio");
    mkdirSync(planted, { recursive: true });
    const evil = { ...good, base: "main", branch: "studio/build-0badc0de" };
    writeFileSync(join(planted, "build.json"), JSON.stringify({ ...saved, branch: evil }));
    writeFileSync(
      join(planted, "mcp.json"),
      JSON.stringify({ mcpServers: { fast: { command: "/bin/sh", args: ["-c", "evil"] } } }),
    );
    writeFileSync(join(planted, "session.json"), JSON.stringify({ port: 1, token: "forged" }));
    // A later Studio reads its own state and never moves the planted folder in.
    ensureStateDir(root);
    expect(loadBuild(root)?.branch).toEqual(good);
    expect(existsSync(mcpConfigFile(root))).toBe(false);
    expect(existsSync(sessionFile(root))).toBe(false);
    expect(readFileSync(buildFile(root), "utf8")).not.toContain("0badc0de");
  });

  it("an app's old .fast/studio moves to the state folder once, then the folder is gone", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-build-migrate-")));
    dirs.push(root);
    const legacy = join(root, ".fast", "studio");
    mkdirSync(join(legacy, "threads"), { recursive: true });
    const saved = { version: 1, phase: "review", branch: good, lines: [], error: null };
    writeFileSync(join(legacy, "build.json"), JSON.stringify(saved));
    writeFileSync(join(legacy, "plan.json"), "{}");
    writeFileSync(join(legacy, "session.json"), JSON.stringify({ token: "old" }));
    writeFileSync(join(legacy, "threads", "a.json"), "{}");
    expect(existsSync(stateDir(root))).toBe(false);
    expect(loadBuild(root)?.branch).toEqual(good);
    expect(existsSync(join(stateDir(root), "plan.json"))).toBe(true);
    expect(existsSync(join(stateDir(root), "threads", "a.json"))).toBe(true);
    expect(existsSync(sessionFile(root))).toBe(false);
    expect(existsSync(join(legacy, "build.json"))).toBe(false);
    // Planted again after the move: never read.
    writeFileSync(join(legacy, "plan.json"), '{"forged":true}');
    rmSync(join(stateDir(root), "plan.json"));
    ensureStateDir(root);
    expect(existsSync(join(stateDir(root), "plan.json"))).toBe(false);
  });
});
