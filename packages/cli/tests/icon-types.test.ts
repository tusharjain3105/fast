import { afterAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  findTypedIconSets,
  iconTypesPath,
  renderIconTypes,
  watchIconSets,
  writeIconTypes,
} from "../src/icon-types";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-131 Task 2: .fast/icons.d.ts types every icon of the installed sets, so a
// misspelt icon fails tsc and an editor completes both import forms.

const DIR = fixtureDir("icon-types");
const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

function check(page: string): { exitCode: number; output: string } {
  writeFixture(DIR, { "routes/index.tsx": page });
  writeIconTypes(DIR, {});
  return typecheck(DIR);
}

// ---------------------------------------------------------------------------
// Task 2: which sets are typed
// ---------------------------------------------------------------------------

describe("findTypedIconSets(): installed sets", () => {
  it("finds every @iconify-json package above the app", () => {
    const sets = findTypedIconSets(REPO_ROOT, {}).map((set) => set.prefix);
    expect(sets).toContain("lucide");
    expect(sets).toContain("radix-icons");
  });

  it("icons.sets limits the typed sets", () => {
    const sets = findTypedIconSets(REPO_ROOT, { sets: ["radix-icons"] }).map((set) => set.prefix);
    expect(sets).toEqual(["radix-icons"]);
  });

  it("with only the full @iconify/json, types only the sets icons.sets lists", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-icon-types-")));
    try {
      mkdirSync(join(dir, "node_modules", "@iconify", "json", "json"), { recursive: true });
      const set = { prefix: "full", icons: { dot: { body: "<circle r='1'/>" } } };
      writeFileSync(
        join(dir, "node_modules", "@iconify", "json", "json", "full.json"),
        JSON.stringify(set),
      );
      expect(findTypedIconSets(dir, {})).toEqual([]);
      expect(findTypedIconSets(dir, { sets: ["full"] }).map((s) => s.prefix)).toEqual(["full"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("renderIconTypes(): the declarations", () => {
  it("one module per icon and one per set with PascalCase exports, aliases included", () => {
    const text = renderIconTypes(findTypedIconSets(REPO_ROOT, { sets: ["lucide"] }));
    expect(text).toContain('declare module "~icons/lucide/house" { const Icon');
    expect(text).toContain('declare module "~icons/lucide/home" { const Icon');
    expect(text).toContain('declare module "~icons/lucide" {');
    expect(text).toContain("  export const House: Icon;");
    expect(text).toContain("  export const Home: Icon;");
    expect(text).not.toMatch(/^(import|export) /m);
  });

  it("writes .fast/icons.d.ts only when it changed", () => {
    writeFixture(DIR, { "routes/index.tsx": "export default function P() { return null; }\n" });
    expect(writeIconTypes(DIR, {})).toBe(true);
    expect(writeIconTypes(DIR, {})).toBe(false);
    expect(readFileSync(iconTypesPath(DIR), "utf8")).toContain("~icons/radix-icons");
  });

  it("writes nothing for an app with no icon sets", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-icon-types-none-")));
    try {
      expect(writeIconTypes(dir, {})).toBe(false);
      expect(existsSync(iconTypesPath(dir))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Task 2: tsc
// ---------------------------------------------------------------------------

describe(".fast/icons.d.ts: tsc", () => {
  it("both import forms type-check, with the component's props", () => {
    const result = check(`import Home from "~icons/lucide/home";
import { Accessibility } from "~icons/radix-icons";
import { House, Menu as MenuIcon } from "~icons/lucide";

export default function Page() {
  return (
    <p>
      <Home class="a" />
      <House aria-label="Home" width={20} />
      <MenuIcon title="Menu" stroke-width="1.5" />
      <Accessibility />
    </p>
  );
}
`);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("a misspelt icon in the path form fails tsc", () => {
    const result = check(`import Hosue from "~icons/lucide/hosue";
export default function Page() { return <Hosue />; }
`);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("~icons/lucide/hosue");
  }, 60_000);

  it("a misspelt named icon fails tsc", () => {
    const result = check(`import { Hosue } from "~icons/lucide";
export default function Page() { return <Hosue />; }
`);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("Hosue");
  }, 60_000);
});

// ---------------------------------------------------------------------------
// PRD-131 review: fast dev keeps the types current
// ---------------------------------------------------------------------------

describe("watchIconSets(): a set added or removed under fast dev", () => {
  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(30);
  }

  it("rewrites .fast/icons.d.ts when bun add or bun remove changes package.json", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-icon-watch-")));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "app" }));
    const types = (): string =>
      existsSync(iconTypesPath(dir)) ? readFileSync(iconTypesPath(dir), "utf8") : "";
    const stop = watchIconSets(dir, {});
    // macOS starts delivering a new watch's events a moment after it is opened.
    await Bun.sleep(300);
    try {
      const setDir = join(dir, "node_modules", "@iconify-json", "added");
      mkdirSync(setDir, { recursive: true });
      writeFileSync(
        join(setDir, "icons.json"),
        JSON.stringify({ prefix: "added", icons: { dot: { body: "<circle r='1'/>" } } }),
      );
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "app", devDependencies: { "@iconify-json/added": "1" } }),
      );
      await until(() => types().includes('"~icons/added/dot"'));
      expect(types()).toContain('declare module "~icons/added" {');

      await Bun.sleep(100);
      rmSync(setDir, { recursive: true, force: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "app" }));
      await until(() => !types().includes("~icons/added"));
      expect(types()).not.toContain("~icons/added");
    } finally {
      stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("assets.d.ts: ?component imports in tsc", () => {
  it("an SVG file imported with ?component is an icon component", () => {
    const assets = join(REPO_ROOT, "packages", "core", "src", "assets.d.ts");
    writeFixture(DIR, {
      "routes/index.tsx": `import Logo from "./logo.svg?component";
import url from "./logo.svg";

export default function Page() {
  return <p><Logo class="logo" aria-label="Logo" /><img src={url} /></p>;
}
`,
      "client/assets.d.ts": `/// <reference path=${JSON.stringify(assets)} />\n`,
    });
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
