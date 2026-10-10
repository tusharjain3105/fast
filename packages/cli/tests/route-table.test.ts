import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  dynamicLoader,
  fromManifest,
  fromScan,
  manifestFor,
  missingFromManifest,
} from "../src/route-table";

/**
 * PRD-39: dev and production must build the same route table.
 *
 * The dev server walks `pages/` and imports each module. A built server has no
 * `pages/` directory, so it reads a manifest instead. Those two paths having
 * separate implementations is exactly how the current divergence happened:
 * dual-response GET, Sec-Fetch-Dest discrimination and 405 all landed on the
 * dev path, and production grew none of them because nothing exercised it.
 *
 * The load-bearing test is the first one. If a scan and a manifest can disagree
 * about what a route is, everything downstream inherits the disagreement.
 */

const DIR = join(process.cwd(), "temp-route-table");

function write(rel: string, body: string): void {
  const full = join(DIR, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

const PAGE = `export default function Page() { return null; }`;

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  // A page under a free filename.
  write("pages/explore.tsx", PAGE);
  // Handler-only, and a .ts file: scanPages cannot see this at all, which is
  // why the manifest has been missing every API route.
  write("pages/api/riffs.ts", `export const GET = () => 1;\nexport const POST = () => 2;`);
  // One file serving both audiences.
  write("pages/hashtags.tsx", `${PAGE}\nexport const GET = () => 1;`);
  // The classic pair.
  write("pages/classic/page.tsx", PAGE);
  write("pages/classic/route.ts", `export const DELETE = () => 1;`);
  // A socket.
  write("pages/live/ws.ts", `export const open = () => {};`);
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

/** Comparable shape: the parts a dispatcher actually reads. */
function shape(table: Awaited<ReturnType<typeof fromScan>>) {
  return [...table.routes]
    .map((r) => ({
      path: r.path,
      hasPage: r.page !== undefined,
      methods: Object.keys(r.methods).sort(),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

describe("fromScan", () => {
  it("finds pages, handler-only modules, unified files and the classic pair", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(shape(table)).toEqual([
      { path: "/api/riffs", hasPage: false, methods: ["GET", "POST"] },
      { path: "/classic", hasPage: true, methods: ["DELETE"] },
      { path: "/explore", hasPage: true, methods: [] },
      { path: "/hashtags", hasPage: true, methods: ["GET"] },
    ]);
  });

  it("finds websocket routes", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(table.sockets.map((s) => s.path)).toEqual(["/live"]);
  });
});

describe("fromManifest", () => {
  it("produces the same table a scan produces", async () => {
    // The property everything else depends on.
    const scanned = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(scanned, DIR);
    const loaded = await fromManifest(manifest, dynamicLoader(DIR));
    expect(shape(loaded)).toEqual(shape(scanned));
  });

  it("carries the same websocket routes", async () => {
    const scanned = await fromScan(join(DIR, "pages"));
    const loaded = await fromManifest(manifestFor(scanned, DIR), dynamicLoader(DIR));
    expect(loaded.sockets.map((s) => s.path)).toEqual(scanned.sockets.map((s) => s.path));
  });

  it("yields callable handlers, not just paths", async () => {
    // A table that lists a route but cannot invoke it is worse than no table:
    // the dispatcher matches and then fails at call time.
    const loaded = await fromManifest(
      manifestFor(await fromScan(join(DIR, "pages")), DIR),
      dynamicLoader(DIR),
    );
    const route = loaded.routes.find((r) => r.path === "/api/riffs");
    expect(typeof route?.methods.GET).toBe("function");
    expect(await route?.methods.GET?.({} as never)).toBe(1);
  });

  it("yields a callable page component", async () => {
    const loaded = await fromManifest(
      manifestFor(await fromScan(join(DIR, "pages")), DIR),
      dynamicLoader(DIR),
    );
    expect(typeof loaded.routes.find((r) => r.path === "/explore")?.page).toBe("function");
  });
});

describe("manifestFor", () => {
  it("writes every path relative to the project root", async () => {
    // An absolute path is a build-machine path. A manifest produced in CI and
    // run in a container resolves none of them.
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const files = [
      ...manifest.routes.flatMap((r) => r.files),
      ...manifest.sockets.map((s) => s.file),
    ];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file.startsWith("/")).toBe(false);
      expect(file).not.toContain(DIR);
    }
  });

  it("stamps a version", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    expect(typeof manifest.version).toBe("number");
    expect(manifest.version).toBeGreaterThan(0);
  });

  it("records every file contributing to a path, not just one", async () => {
    // page.tsx alongside route.ts is the classic pair. Recording one loses the
    // other's exports when the table is rebuilt.
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const classic = manifest.routes.find((r) => r.path === "/classic");
    expect(classic?.files).toHaveLength(2);
  });

  it("records which file is the page, whatever order the files came in", async () => {
    // A built server renders the page from this file. It used to take files[0],
    // and when route.ts came first the page had no default export: a 500.
    const scanned = await fromScan(join(DIR, "pages"));
    const classic = scanned.routes.find((r) => r.path === "/classic");
    if (classic === undefined) throw new Error("no /classic route");
    classic.files = [...classic.files].reverse();
    const manifest = manifestFor(scanned, DIR);
    for (const order of [manifest, manifestFor(await fromScan(join(DIR, "pages")), DIR)]) {
      expect(order.routes.find((r) => r.path === "/classic")?.pageFile).toBe(
        "pages/classic/page.tsx",
      );
    }
    expect(manifest.routes.find((r) => r.path === "/api/riffs")?.pageFile).toBeUndefined();
    expect(manifest.routes.find((r) => r.path === "/hashtags")?.pageFile).toBe(
      "pages/hashtags.tsx",
    );
  });

  it("records which methods each route answers", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    expect(riffs?.methods.sort()).toEqual(["GET", "POST"]);
    expect(riffs?.hasPage).toBe(false);
  });
});

describe("manifest validation", () => {
  const base = { version: 1, routes: [], sockets: [] };

  it("refuses a manifest version it does not know, naming the version", async () => {
    // The manifest is generated code. When its shape changes, a server reading
    // an older one should say so, rather than failing later on a field that is
    // absent for reasons the error does not explain.
    const error = await fromManifest({ ...base, version: 99 } as never, dynamicLoader(DIR)).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("99");
    expect(error!.message.toLowerCase()).toContain("rebuild");
  });

  it("accepts the current version", async () => {
    await expect(fromManifest(base as never, dynamicLoader(DIR))).resolves.toBeDefined();
  });

  it("refuses an absolute route path, naming the route", async () => {
    const manifest = {
      ...base,
      routes: [
        { path: "/x", files: ["/Users/someone/build/pages/x.tsx"], hasPage: true, methods: [] },
      ],
    };
    const error = await fromManifest(manifest as never, dynamicLoader(DIR)).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error!.message).toContain("/x");
    expect(error!.message.toLowerCase()).toContain("relative");
  });

  it("refuses an absolute socket path", async () => {
    const manifest = { ...base, sockets: [{ path: "/live", file: "/Users/someone/ws.ts" }] };
    await expect(fromManifest(manifest as never, dynamicLoader(DIR))).rejects.toThrow(/\/live/);
  });

  it("resolves relative paths against the root the loader was given", async () => {
    // The same manifest has to work from a different checkout directory, which
    // is the whole reason paths are relative.
    const scanned = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(scanned, DIR);
    const loaded = await fromManifest(manifest, dynamicLoader(DIR));
    // The table keeps relative identities: they are what makes a manifest
    // portable between the machine that built it and the one that runs it.
    for (const route of loaded.routes) {
      for (const file of route.files) {
        expect(file.startsWith("/")).toBe(false);
        expect(file).not.toContain(DIR);
      }
    }
  });
});

describe("loading strategy", () => {
  it("takes a loader rather than importing by path itself", async () => {
    // The generated manifest is a module with static imports, so the bundler
    // includes the handlers and the standalone binary works. Importing by path
    // at runtime would defeat both: in a bundled server the source files are
    // not there to import.
    const seen: string[] = [];
    const scanned = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(scanned, DIR);
    await fromManifest(manifest, async (file) => {
      seen.push(file);
      return dynamicLoader(DIR)(file);
    });
    expect(seen.length).toBeGreaterThan(0);
    for (const file of seen) expect(file.startsWith("/")).toBe(false);
  });

  it("asks for every contributing file of a multi-file route", async () => {
    const seen: string[] = [];
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    await fromManifest(manifest, async (file) => {
      seen.push(file);
      return dynamicLoader(DIR)(file);
    });
    const classic = seen.filter((f) => f.includes("classic"));
    expect(classic).toHaveLength(2);
  });
});

describe("manifest completeness", () => {
  it("reports a scanned route the manifest does not carry", async () => {
    // The root cause of every production 404: the manifest was built from
    // scanPages, which matches .tsx, so handler-only modules under pages/api
    // silently never appeared. The e2e suite catches the symptom at run time;
    // this catches the cause at build time, where the fix is obvious.
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.routes = manifest.routes.filter((r) => r.path !== "/api/riffs");

    const missing = missingFromManifest(table, manifest);
    expect(missing).toEqual(["/api/riffs"]);
  });

  it("reports a dropped websocket route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.sockets = [];
    expect(missingFromManifest(table, manifest)).toEqual(["/live (websocket)"]);
  });

  it("reports a route whose methods were dropped", async () => {
    // A route present but missing POST is as broken as one missing entirely,
    // and harder to notice.
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    riffs!.methods = ["GET"];
    expect(missingFromManifest(table, manifest)).toEqual(["POST /api/riffs"]);
  });

  it("reports a page that was dropped from its route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const explore = manifest.routes.find((r) => r.path === "/explore");
    explore!.hasPage = false;
    expect(missingFromManifest(table, manifest)).toEqual(["/explore (page)"]);
  });

  it("finds nothing missing when the manifest matches the scan", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(missingFromManifest(table, manifestFor(table, DIR))).toEqual([]);
  });

  it("lists every omission, not just the first", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.routes = manifest.routes.filter((r) => r.path === "/explore");
    manifest.sockets = [];
    expect(missingFromManifest(table, manifest).length).toBeGreaterThan(2);
  });
});
