// PRD-160 task 2: the route table `fast build` prints, and render.default in
// fast.config.ts, the switch that restores ssr as the default.
import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEV_RENDER_MODES_FILE,
  formatRouteTable,
  loadRenderModes,
  readDevRenderModesRecord,
  readRenderDefault,
  routeTableRows,
} from "../src/build-render-modes";
import { isInvalidConfig, resolvedConfigRows, validateFastConfig } from "../src/config";
import { cachedRenderMode, forgetRenderMode } from "../src/resolved-render-mode";

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, process.cwd());
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Task 2: render.default
// ---------------------------------------------------------------------------

describe("render.default: the default render mode", () => {
  it("is auto when unset", () => {
    expect(readRenderDefault(undefined)).toBe("auto");
    expect(readRenderDefault({})).toBe("auto");
    expect(readRenderDefault({ render: {} })).toBe("auto");
  });

  it("reads auto and ssr", () => {
    expect(readRenderDefault({ render: { default: "auto" } })).toBe("auto");
    expect(readRenderDefault({ render: { default: "ssr" } })).toBe("ssr");
  });

  it("accepts both values in fast.config.ts", () => {
    expect(messageOf({ render: { default: "auto" } })).toBe("");
    expect(messageOf({ render: { default: "ssr" } })).toBe("");
  });

  it("refuses any other value, naming the two it takes", () => {
    expect(messageOf({ render: { default: "static" } })).toBe(
      'fast.config.ts: render.default must be "auto" or "ssr", not "static".',
    );
    expect(messageOf({ render: { default: true } })).toBe(
      "fast.config.ts: render.default must be a string, not true.",
    );
    expect(messageOf({ render: "ssr" })).toBe(
      'fast.config.ts: render must be an object, not "ssr".',
    );
    expect(messageOf({ render: { mode: "ssr" } })).toBe(
      'fast.config.ts: unknown key "render.mode". Known keys: render.default.',
    );
  });

  it("fast config shows it, auto by default", () => {
    const row = resolvedConfigRows(undefined).find((entry) => entry.key === "render.default");
    expect(row).toEqual({ key: "render.default", value: "auto", source: "default" });
  });
});

// ---------------------------------------------------------------------------
// Task 2: the route table
// ---------------------------------------------------------------------------

describe("routeTableRows(): one row per page", () => {
  it("auto static, auto ssr with its reason and line, declared", () => {
    const rows = routeTableRows([
      { route: "/", paths: [{ path: "/", mode: "static", source: "auto" }] },
      {
        route: "/dashboard",
        paths: [
          {
            path: "/dashboard",
            mode: "ssr",
            source: "auto",
            reason: 'reads cookie "session"',
            at: "routes/_middleware.ts:12",
          },
        ],
      },
      {
        route: "/posts/[slug]",
        paths: [{ path: "/posts/:slug", mode: "ssr", source: "auto", reason: "has params" }],
      },
      { route: "/admin", paths: [{ path: "/admin", mode: "ssr", source: "declared" }] },
    ]);
    expect(rows).toEqual([
      { route: "/", mode: "static", why: "auto" },
      {
        route: "/dashboard",
        mode: "ssr",
        why: 'auto: reads cookie "session" (routes/_middleware.ts:12)',
      },
      { route: "/posts/[slug]", mode: "ssr", why: "auto: has params" },
      { route: "/admin", mode: "ssr", why: "declared" },
    ]);
  });

  it("a params() page whose paths all agree: one row", () => {
    const rows = routeTableRows([
      {
        route: "/docs/[slug]",
        paths: [
          { path: "/docs/a", mode: "static", source: "auto" },
          { path: "/docs/b", mode: "static", source: "auto" },
        ],
      },
    ]);
    expect(rows).toEqual([{ route: "/docs/[slug]", mode: "static", why: "auto" }]);
  });

  it("a params() page whose paths differ: one row per path", () => {
    const rows = routeTableRows([
      {
        route: "/docs/[slug]",
        paths: [
          { path: "/docs/a", mode: "static", source: "auto" },
          { path: "/docs/b", mode: "ssr", source: "auto", reason: 'reads cookie "x"' },
        ],
      },
    ]);
    expect(rows).toEqual([
      { route: "/docs/a", mode: "static", why: "auto" },
      { route: "/docs/b", mode: "ssr", why: 'auto: reads cookie "x"' },
    ]);
  });

  it("a reason that runs to several sentences: its first one", () => {
    const rows = routeTableRows([
      {
        route: "/wizard",
        paths: [
          {
            path: "/wizard",
            mode: "ssr",
            source: "auto",
            reason: 'render failed: flow "w" depends on the visitor. Render the page per request.',
            at: "routes/wizard.tsx:5",
          },
        ],
      },
    ]);
    expect(rows[0]?.why).toBe(
      'auto: render failed: flow "w" depends on the visitor. (routes/wizard.tsx:5)',
    );
  });

  it('render.default "ssr": an undeclared page says so', () => {
    const rows = routeTableRows([{ route: "/about", paths: [], off: true }]);
    expect(rows).toEqual([{ route: "/about", mode: "ssr", why: 'render.default "ssr"' }]);
  });
});

describe("formatRouteTable(): aligned columns", () => {
  it("prints the header and pads each column to its widest cell", () => {
    const text = formatRouteTable([
      { route: "/", mode: "static", why: "auto" },
      { route: "/posts/[slug]", mode: "ssr", why: "auto: has params" },
    ]);
    expect(text).toBe(
      [
        "  Route           Mode     Why",
        "  /               static   auto",
        "  /posts/[slug]   ssr      auto: has params",
      ].join("\n"),
    );
  });

  it("holds no em dash", () => {
    const text = formatRouteTable([{ route: "/a", mode: "ssr", why: "auto: render failed" }]);
    expect(text).not.toContain(String.fromCharCode(0x2014));
  });
});

// ---------------------------------------------------------------------------
// Task 2 review: the record answers per path
// ---------------------------------------------------------------------------

describe("loadRenderModes(): the build's record, per page and per path", () => {
  it("a params() page answers each listed path with its own mode, any other with the page's", () => {
    const dist = mkdtempSync(join(tmpdir(), "fast-render-record-"));
    try {
      writeFileSync(
        join(dist, "render-modes.json"),
        JSON.stringify({
          "routes/docs/[slug].tsx": {
            mode: "ssr",
            source: "auto",
            reason: 'reads cookie "x"',
            paths: {
              "/docs/a": { mode: "static", source: "auto" },
              "/docs/b": { mode: "ssr", source: "auto", reason: 'reads cookie "x"' },
            },
          },
        }),
      );
      expect(loadRenderModes(dist, "/app")).toBe(1);
      for (const file of ["routes/docs/[slug].tsx", "/app/routes/docs/[slug].tsx"]) {
        expect(cachedRenderMode(file, undefined, "/docs/a").mode).toBe("static");
        expect(cachedRenderMode(file, undefined, "/docs/b").mode).toBe("ssr");
        expect(cachedRenderMode(file, undefined, "/docs/c").mode).toBe("ssr");
        expect(cachedRenderMode(file, undefined).mode).toBe("ssr");
        // A declared mode still wins.
        expect(cachedRenderMode(file, "isr", "/docs/a").mode).toBe("isr");
      }
    } finally {
      forgetRenderMode();
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-160 task 3 review: a dev record is trusted only from the process that wrote it
// ---------------------------------------------------------------------------
describe("readDevRenderModesRecord(): only a live writer's record", () => {
  it("another live process: trusted when its start time matches, not when the pid was reused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fast-dev-record-"));
    const other = Bun.spawn(["sleep", "30"]);
    try {
      const startedAt = Date.now();
      const pages = { "routes/a.tsx": { mode: "static", source: "auto" } };
      const write = (stamp: number): void =>
        writeFileSync(
          join(dir, DEV_RENDER_MODES_FILE),
          JSON.stringify({ pid: other.pid, startedAt: stamp, pages }),
        );
      write(startedAt);
      expect(readDevRenderModesRecord(dir)?.get("routes/a.tsx")?.mode).toBe("static");
      write(startedAt - 3_600_000);
      expect(readDevRenderModesRecord(dir)).toBeNull();
      other.kill();
      await other.exited;
      write(startedAt);
      expect(readDevRenderModesRecord(dir)).toBeNull();
    } finally {
      other.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
