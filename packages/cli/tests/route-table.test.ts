import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  dynamicLoader,
  fromManifest,
  fromScan,
  loadExport,
  manifestFor,
  missingFromManifest,
} from "../src/route-table";

// PRD-39 and PRD-74: dev and production build the same static table, and
// neither imports a route module until a request needs one.

const DIR = join(process.cwd(), "temp-route-table");
const PAGE = `export default function Page() { return null; }`;

function write(rel: string, body: string): void {
  const full = join(DIR, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  write("pages/explore.tsx", PAGE);
  write("pages/api/riffs.ts", `export const GET = () => 1;\nexport const POST = () => 2;`);
  write("pages/hashtags.tsx", `${PAGE}\nexport const GET = () => 1;`);
  write("pages/classic/page.tsx", PAGE);
  write("pages/classic/route.ts", `export const DELETE = () => 1;`);
  write("pages/live/ws.ts", `export const open = () => {};`);
  write("pages/side.tsx", `globalThis.__routeTableImported = true;\n${PAGE}`);
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

function shape(table: Awaited<ReturnType<typeof fromScan>>) {
  return [...table.routes]
    .map((r) => ({ path: r.path, hasPage: r.hasPage, methods: Object.keys(r.methods).sort() }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

describe("fromScan - static table", () => {
  it("finds pages, handler-only modules, unified files and the classic pair", async () => {
    expect(shape(await fromScan(join(DIR, "pages")))).toEqual([
      { path: "/api/riffs", hasPage: false, methods: ["GET", "POST"] },
      { path: "/classic", hasPage: true, methods: ["DELETE"] },
      { path: "/explore", hasPage: true, methods: [] },
      { path: "/hashtags", hasPage: true, methods: ["GET"] },
      { path: "/side", hasPage: true, methods: [] },
    ]);
  });

  it("imports no route module while building the table", async () => {
    await fromScan(join(DIR, "pages"));
    expect((globalThis as Record<string, unknown>).__routeTableImported).toBeUndefined();
  });

  it("records which file answers each method", async () => {
    const classic = (await fromScan(join(DIR, "pages"))).routes.find((r) => r.path === "/classic");
    expect(classic?.methods.DELETE).toContain(join("classic", "route.ts"));
    expect(classic?.file).toContain(join("classic", "page.tsx"));
  });

  it("finds websocket routes", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(table.sockets.map((s) => s.path)).toEqual(["/live"]);
  });
});

describe("fromManifest - same table, no imports", () => {
  it("produces the same table a scan produces", async () => {
    const scanned = await fromScan(join(DIR, "pages"));
    expect(shape(fromManifest(manifestFor(scanned, DIR)))).toEqual(shape(scanned));
  });

  it("carries the same websocket routes", async () => {
    const scanned = await fromScan(join(DIR, "pages"));
    const loaded = fromManifest(manifestFor(scanned, DIR));
    expect(loaded.sockets.map((s) => s.path)).toEqual(scanned.sockets.map((s) => s.path));
  });

  it("keeps project-relative identities", async () => {
    const loaded = fromManifest(manifestFor(await fromScan(join(DIR, "pages")), DIR));
    for (const route of loaded.routes) {
      for (const file of [...route.files, ...Object.values(route.methods)]) {
        expect(file.startsWith("/")).toBe(false);
        expect(file).not.toContain(DIR);
      }
    }
  });
});

describe("loadExport - import on demand", () => {
  it("imports a handler only when asked, through the given loader", async () => {
    const table = fromManifest(manifestFor(await fromScan(join(DIR, "pages")), DIR));
    const riffs = table.routes.find((r) => r.path === "/api/riffs");
    const seen: string[] = [];
    const load = dynamicLoader(DIR);
    const handler = await loadExport(
      async (file) => {
        seen.push(file);
        return load(file);
      },
      riffs?.methods.GET ?? "",
      "GET",
    );
    expect(seen).toEqual([join("pages", "api", "riffs.ts")]);
    expect((handler as () => number)()).toBe(1);
  });

  it("names the file and the export when the export has gone", async () => {
    await expect(loadExport(async () => ({}), "pages/x.ts", "GET")).rejects.toThrow(
      /pages\/x\.ts.*GET/,
    );
  });
});

describe("manifestFor - portable manifest", () => {
  it("writes every path relative to the project root", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const files = [
      ...manifest.routes.flatMap((r) => [...r.files, ...Object.values(r.methods)]),
      ...manifest.sockets.map((s) => s.file),
    ];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file.startsWith("/")).toBe(false);
      expect(file).not.toContain(DIR);
    }
  });

  it("stamps version 2", async () => {
    expect(manifestFor(await fromScan(join(DIR, "pages")), DIR).version).toBe(2);
  });

  it("records every file contributing to a path", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    expect(manifest.routes.find((r) => r.path === "/classic")?.files).toHaveLength(2);
  });

  it("records which file answers each method", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    expect(Object.keys(riffs?.methods ?? {}).sort()).toEqual(["GET", "POST"]);
    expect(riffs?.hasPage).toBe(false);
  });
});

describe("manifest validation - refusals", () => {
  const base = { version: 2, routes: [], sockets: [] };

  it("refuses a manifest version it does not know, naming the version", () => {
    expect(() => fromManifest({ ...base, version: 99 } as never)).toThrow(/99[\s\S]*[Rr]ebuild/);
  });

  it("accepts the current version", () => {
    expect(fromManifest(base as never).routes).toEqual([]);
  });

  it("refuses an absolute route file, naming the route", () => {
    const manifest = {
      ...base,
      routes: [
        {
          path: "/x",
          file: "/Users/someone/build/pages/x.tsx",
          files: ["/Users/someone/build/pages/x.tsx"],
          hasPage: true,
          hasLoader: false,
          methods: {},
        },
      ],
    };
    expect(() => fromManifest(manifest as never)).toThrow(/\/x[\s\S]*relative/);
  });

  it("refuses an absolute socket path", () => {
    const manifest = { ...base, sockets: [{ path: "/live", file: "/Users/someone/ws.ts" }] };
    expect(() => fromManifest(manifest as never)).toThrow(/\/live/);
  });
});

describe("manifest completeness - build-time check", () => {
  it("reports a scanned route the manifest does not carry", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.routes = manifest.routes.filter((r) => r.path !== "/api/riffs");
    expect(missingFromManifest(table, manifest)).toEqual(["/api/riffs"]);
  });

  it("reports a dropped websocket route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.sockets = [];
    expect(missingFromManifest(table, manifest)).toEqual(["/live (websocket)"]);
  });

  it("reports a route whose methods were dropped", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    if (riffs !== undefined) delete riffs.methods.POST;
    expect(missingFromManifest(table, manifest)).toEqual(["POST /api/riffs"]);
  });

  it("reports a page that was dropped from its route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const explore = manifest.routes.find((r) => r.path === "/explore");
    if (explore !== undefined) explore.hasPage = false;
    expect(missingFromManifest(table, manifest)).toEqual(["/explore (page)"]);
  });

  it("finds nothing missing when the manifest matches the scan", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(missingFromManifest(table, manifestFor(table, DIR))).toEqual([]);
  });
});
