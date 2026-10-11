import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { createRouteIndex, legacyAliasHint, scanRoutes } from "../../src/router/scanner";

// PRD-74 FR4: index is the only filename that adds no segment.

const ROOT = join(process.cwd(), "temp-legacy-aliases");
const DIR = join(ROOT, "routes");
const PAGE = `export default function Page() { return null; }`;

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe("page and route - ordinary names", () => {
  it("serves page.tsx and route.ts under their own segment", async () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    write("api/route.ts", `export const GET = () => 1;`);
    write("index.tsx", PAGE);
    write("docs/index.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id]).sort()).toEqual([
      ["/", "/"],
      ["/api/route", "/api/route"],
      ["/blog/page", "/blog/page"],
      ["/docs", "/docs"],
    ]);
  });
});

describe("legacyAliasHint() - the one-line dev hint", () => {
  it("names the URL the file now serves and the rename that restores the old one", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    const [file] = createRouteIndex(DIR).files();
    const hint = legacyAliasHint(file, DIR);
    expect(hint).toContain("routes/blog/page.tsx");
    expect(hint).toContain("/blog/page");
    expect(hint).toContain("index.tsx");
    expect(hint).toContain("serve /blog");
  });

  it("names the configured routes directory relative to the app", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    const [file] = createRouteIndex(DIR).files();
    expect(legacyAliasHint(file, DIR, "src/app")).toContain("src/app/blog/page.tsx");
  });

  it("says nothing for index, any other name, or a file with a path override", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("index.tsx", PAGE);
    write("about.tsx", PAGE);
    write("legacy/page.tsx", `export const path = "/old";\n${PAGE}`);
    for (const file of createRouteIndex(DIR).files()) expect(legacyAliasHint(file, DIR)).toBeNull();
  });
});

describe("legacyAliasHint() - a leftover ws.ts", () => {
  const WS = `export const open = ({ ws }) => ws.join("room");\nexport const close = () => {};`;

  it("keeps a ws.ts with only open, message or close out of the table, and hints at socket", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("chat/ws.ts", WS);
    const index = createRouteIndex(DIR);
    expect(index.files()).toEqual([]);
    const [file] = index.legacyFiles();
    const hint = legacyAliasHint(file, DIR);
    expect(hint).toContain("routes/chat/ws.ts");
    expect(hint).toContain("is not a route");
    expect(hint).toContain("export const socket = defineSocket({...})");
    expect(hint).toContain("/chat");
  });

  it("hints for a ws.ts that is a route for another reason but has no socket export", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("chat/ws.ts", `${WS}\nexport const GET = () => 1;`);
    const [file] = createRouteIndex(DIR).files();
    expect(legacyAliasHint(file, DIR)).toContain("export const socket = defineSocket({...})");
  });

  it("says nothing for a ws.ts with a socket export, or one without socket callbacks", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("live/ws.ts", `export const socket = {};\nexport const open = () => {};`);
    write("util/ws.ts", `export const helper = () => 1;`);
    const index = createRouteIndex(DIR);
    expect(index.legacyFiles()).toEqual([]);
    for (const file of index.files()) expect(legacyAliasHint(file, DIR)).toBeNull();
  });

  it("follows edits: a new ws.ts appears, a migrated one disappears", () => {
    rmSync(DIR, { recursive: true, force: true });
    mkdirSync(DIR, { recursive: true });
    const index = createRouteIndex(DIR);
    write("chat/ws.ts", WS);
    index.update(join(DIR, "chat"));
    expect(index.legacyFiles()).toHaveLength(1);
    write("chat/ws.ts", `export const socket = {};`);
    index.update(join(DIR, "chat", "ws.ts"));
    expect(index.legacyFiles()).toEqual([]);
  });
});
