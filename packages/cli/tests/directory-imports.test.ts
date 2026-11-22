import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { importSpecifiers } from "../src/import-graph";
import { type AppServer, serveApp, writeApp } from "./helpers/app-server";

// A directory import (`"."`, `".."`, `"./ui"`) resolves through the folder's
// index file in TypeScript and Bun. The browser has no such rule, so the dev
// server must hand it the file's URL, never the bare specifier.

const FILES: Record<string, string> = {
  "routes/ui/index.tsx": `export const Badge = (props: { label: string }) => <span>{props.label}</span>;
export const Arrow = () => <i>-&gt;</i>;
`,
  "routes/ui/featured.tsx": `import { Badge } from ".";
import { Arrow } from "./";
export const Featured = () => <p><Badge label="featured" /><Arrow /></p>;
`,
  "routes/ui/nested/deep.tsx": `import { Badge } from "..";
import { Arrow } from "../";
export const Deep = () => <p><Badge label="deep" /><Arrow /></p>;
`,
  "lib/index.ts": `export const label = "lib";
`,
  "lib/shout.ts": `import { label } from ".";
export const shout = (): string => label.toUpperCase();
`,
  "routes/index.tsx": `import { state } from "@fast/core";
import { shout } from "../lib/shout";
import { label } from "../lib";
import { Badge } from "./ui";
import { Arrow } from "./ui/";
import { Featured } from "./ui/featured";
import { Deep } from "./ui/nested/deep";

export const renderMode = "static";

export default function Home() {
  const clicks = state(0);
  return (
    <main>
      <Badge label={label} /><Arrow /><Featured /><Deep />
      <button onClick={() => clicks.value++}>{shout()} {clicks}</button>
    </main>
  );
}
`,
};

// Each served module, and the project file every relative import of it must name.
const EXPECTED: Record<string, string[]> = {
  "routes/index.tsx": [
    "/lib/shout.ts",
    "/lib/index.ts",
    "/routes/ui/index.tsx",
    "/routes/ui/featured.tsx",
    "/routes/ui/nested/deep.tsx",
  ],
  "routes/ui/featured.tsx": ["/routes/ui/index.tsx"],
  "routes/ui/nested/deep.tsx": ["/routes/ui/index.tsx"],
  "lib/shout.ts": ["/lib/index.ts"],
};

const BARE_DIRECTORY = new Set([".", "..", "./", "../"]);

function projectSpecifiers(code: string): string[] {
  return importSpecifiers(code).filter(
    (specifier) => !specifier.startsWith("@") && !specifier.startsWith("/@"),
  );
}

describe("fast dev: directory imports", () => {
  let dir: string;
  let dev: AppServer;

  beforeAll(async () => {
    dir = writeApp("directory-imports", FILES);
    dev = await serveApp(dir, "dev");
  });

  afterAll(async () => {
    await dev?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  for (const [module, expected] of Object.entries(EXPECTED)) {
    it(`${module}: every directory and relative import names its file`, async () => {
      const response = await fetch(`${dev.origin}/${module}`);
      expect(response.status).toBe(200);
      const specifiers = projectSpecifiers(await response.text());
      expect(specifiers.filter((specifier) => BARE_DIRECTORY.has(specifier))).toEqual([]);
      expect([...new Set(specifiers)]).toEqual(expected);
    });
  }

  it("editing a directory's index updates the modules that import it as '.'", async () => {
    for (const module of Object.keys(EXPECTED)) await fetch(`${dev.origin}/${module}`);
    const socket = new WebSocket(`${dev.origin.replace("http", "ws")}/__fast_hmr`);
    await new Promise((ready) => socket.addEventListener("open", ready, { once: true }));
    const message = new Promise<string>((done) =>
      socket.addEventListener("message", (event) => done(String(event.data)), { once: true }),
    );
    writeFileSync(
      join(dir, "routes/ui/index.tsx"),
      `${FILES["routes/ui/index.tsx"]}export const extra = 1;\n`,
    );
    const payload = await message;
    socket.close();
    expect(payload.startsWith("update:")).toBe(true);
    const modules = (payload.split(":")[2] ?? "").split(",");
    for (const importer of [
      "routes/ui/index.tsx",
      "routes/ui/featured.tsx",
      "routes/ui/nested/deep.tsx",
      "routes/index.tsx",
    ]) {
      expect(modules).toContain(importer);
    }
  }, 30_000);
});
