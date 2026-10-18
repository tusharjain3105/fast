import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  compileIconImports,
  iconComponentName,
  listIconNames,
  loadIconSet,
  resolveIcon,
} from "../src/icons";
import { transform } from "../src/index";

// A file in this package: icon sets resolve from the importing file's directory,
// and the repo root has @iconify-json/lucide and @iconify-json/radix-icons.
const FILE = join(import.meta.dir, "page.tsx");

function compiled(source: string, file = FILE): string {
  const out = compileIconImports(file, source);
  if (out === null) throw new Error("no rewrite");
  return out;
}

// The arguments of every __fastIcon(...) call, parsed back into trees.
function trees(code: string): unknown[] {
  return [...code.matchAll(/__fastIcon\((.*?)\);/g)].map((m) => JSON.parse(m[1] as string));
}

// ---------------------------------------------------------------------------
// Task 1: resolving icon data
// ---------------------------------------------------------------------------

describe("loadIconSet(): installed sets", () => {
  it("reads a per-set package", () => {
    const set = loadIconSet("lucide", import.meta.dir);
    expect(set?.prefix).toBe("lucide");
    expect(set?.source).toBe("@iconify-json/lucide");
  });

  it("returns null for a set that is not installed", () => {
    expect(loadIconSet("not-a-real-set", import.meta.dir)).toBeNull();
  });
});

describe("resolveIcon(): icons and aliases", () => {
  it("a plain icon: its body and the set's size", () => {
    const set = loadIconSet("lucide", import.meta.dir);
    const icon = resolveIcon(set!, "house");
    expect(icon?.width).toBe(24);
    expect(icon?.body).toContain("<path");
  });

  it("an alias resolves to its parent", () => {
    const set = loadIconSet("lucide", import.meta.dir);
    expect(resolveIcon(set!, "home")?.body).toBe(resolveIcon(set!, "house")?.body);
  });

  it("a second set has its own size", () => {
    const set = loadIconSet("radix-icons", import.meta.dir);
    expect(resolveIcon(set!, "accessibility")?.width).toBe(15);
  });

  it("an unknown icon is undefined", () => {
    const set = loadIconSet("lucide", import.meta.dir);
    expect(resolveIcon(set!, "not-an-icon")).toBeUndefined();
  });
});

describe("iconComponentName(): PascalCase names", () => {
  it("joins dash-separated parts", () => {
    expect(iconComponentName("arrow-right")).toBe("ArrowRight");
    expect(iconComponentName("clock-1")).toBe("Clock1");
    expect(iconComponentName("grid-2x2")).toBe("Grid2x2");
  });

  it("lists every icon and alias of a set once, icons first", () => {
    const names = listIconNames(loadIconSet("lucide", import.meta.dir)!);
    expect(names.get("House")).toBe("house");
    expect(names.get("Home")).toBe("home");
    // arrow-down-01 (alias) and arrow-down-0-1 (icon) share a PascalCase name.
    expect(names.get("ArrowDown01")).toBe("arrow-down-0-1");
  });
});

describe("resolveIcon(): alias transformations and the full @iconify/json", () => {
  let dir: string;
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-icons-")));
    const fake = {
      prefix: "fake",
      width: 10,
      height: 20,
      icons: { arrow: { body: '<path d="M0 0h10"/>' } },
      aliases: {
        "arrow-flipped": { parent: "arrow", hFlip: true },
        "arrow-turned": { parent: "arrow", rotate: 1 },
        "arrow-chain": { parent: "arrow-flipped" },
      },
    };
    mkdirSync(join(dir, "node_modules", "@iconify-json", "fake"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", "@iconify-json", "fake", "icons.json"),
      JSON.stringify(fake),
    );
    mkdirSync(join(dir, "node_modules", "@iconify", "json", "json"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", "@iconify", "json", "json", "full.json"),
      JSON.stringify({ ...fake, prefix: "full" }),
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("hFlip wraps the body in a mirroring transform", () => {
    const icon = resolveIcon(loadIconSet("fake", dir)!, "arrow-flipped");
    expect(icon?.body).toBe('<g transform="translate(10 0) scale(-1 1)"><path d="M0 0h10"/></g>');
  });

  it("a quarter turn rotates and swaps width and height", () => {
    const icon = resolveIcon(loadIconSet("fake", dir)!, "arrow-turned");
    expect(icon?.body).toContain("rotate(90 10 10)");
    expect([icon?.width, icon?.height]).toEqual([20, 10]);
  });

  it("an alias of an alias keeps the transformation", () => {
    const icon = resolveIcon(loadIconSet("fake", dir)!, "arrow-chain");
    expect(icon?.body).toContain("scale(-1 1)");
  });

  it("falls back to the full @iconify/json package", () => {
    const set = loadIconSet("full", dir);
    expect(set?.source).toBe("@iconify/json");
    expect(resolveIcon(set!, "arrow")?.height).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// Task 1: compiling the two import forms
// ---------------------------------------------------------------------------

describe("compileIconImports(): import forms", () => {
  it("leaves a file without icon imports alone", () => {
    expect(compileIconImports(FILE, `import { x } from "./x";\n`)).toBeNull();
  });

  it("path form: one component from the icon's data", () => {
    const code = compiled(`import Home from "~icons/lucide/home";\nexport const a = Home;\n`);
    expect(code).toContain('import { _icon as __fastIcon } from "@fast/core";');
    expect(code).toContain("const Home = /* @__PURE__ */ __fastIcon(");
    expect(code).not.toContain("~icons/");
    const [tree] = trees(code) as [[string, Record<string, string>, unknown[]]];
    expect(tree[0]).toBe("svg");
    expect(tree[1]).toEqual({
      xmlns: "http://www.w3.org/2000/svg",
      width: "1em",
      height: "1em",
      viewBox: "0 0 24 24",
    });
    expect(JSON.stringify(tree[2])).toContain("currentColor");
  });

  it("named form: one component per name, PascalCase to the icon name", () => {
    const code = compiled(`import { House, ArrowRight as Next } from "~icons/lucide";\n`);
    expect(code).toContain("const House = ");
    expect(code).toContain("const Next = ");
    expect(trees(code).length).toBe(2);
  });

  it("only the imported icons are emitted", () => {
    const code = compiled(`import { House } from "~icons/lucide";\n`);
    const houseBody = resolveIcon(loadIconSet("lucide", import.meta.dir)!, "house-plus")!.body;
    const plusPath = /d="([^"]+)"/.exec(houseBody)?.[1] as string;
    expect(code.includes(plusPath)).toBe(false);
    expect(code.length).toBeLessThan(1000);
  });

  it("a non-square icon: width follows the aspect ratio", () => {
    const code = compiled(`import { Accessibility } from "~icons/radix-icons";\n`);
    const [tree] = trees(code) as [[string, Record<string, string>]];
    expect(tree[1].viewBox).toBe("0 0 15 15");
    expect(tree[1].width).toBe("1em");
  });

  it("keeps every line where it was", () => {
    const source = `import {\n  House,\n  Menu,\n} from "~icons/lucide";\nconst marker = 5;\n`;
    const code = compiled(source);
    expect(code.split("\n").length).toBe(source.split("\n").length);
    expect(code.split("\n")[4]).toBe("const marker = 5;");
  });

  it("scale and defaultClass set the size and class", () => {
    const code = compileIconImports(FILE, `import { House } from "~icons/lucide";\n`, {
      scale: 1.5,
      defaultClass: "icon",
    }) as string;
    const [tree] = trees(code) as [[string, Record<string, string>]];
    expect(tree[1].width).toBe("1.5em");
    expect(tree[1].class).toBe("icon");
  });

  it("type-only imports are left alone", () => {
    expect(compileIconImports(FILE, `import type { House } from "~icons/lucide";\n`)).toBe(
      `import type { House } from "~icons/lucide";\n`,
    );
  });
});

describe("compileIconImports(): errors", () => {
  it("an unknown set names the import and the install command", () => {
    expect(() => compiled(`import Bolt from "~icons/mdi/flash";\n`)).toThrow(
      /page\.tsx:1:1: import Bolt from "~icons\/mdi\/flash": the icon set "mdi" is not installed\. Run: bun add -d @iconify-json\/mdi/,
    );
  });

  it("an unknown icon in the path form names the import and the set", () => {
    expect(() => compiled(`\nimport Hom from "~icons/lucide/hom";\n`)).toThrow(
      /page\.tsx:2:1: import Hom from "~icons\/lucide\/hom": the lucide set has no icon "hom"/,
    );
  });

  it("an unknown named icon names the export", () => {
    expect(() => compiled(`import { Hosue } from "~icons/lucide";\n`)).toThrow(
      /the lucide set has no icon named Hosue \(from "@iconify-json\/lucide"\)/,
    );
  });

  it("suggests a close name: swapped letters, a prefix, another case", () => {
    expect(() => compiled(`import { Hosue } from "~icons/lucide";\n`)).toThrow(
      "Did you mean House?",
    );
    expect(() => compiled(`import Hom from "~icons/lucide/hom";\n`)).toThrow("Did you mean home?");
    expect(() => compiled(`import { house } from "~icons/lucide";\n`)).toThrow(
      "Did you mean House?",
    );
  });

  it("a default or namespace import of a whole set is an error", () => {
    expect(() => compiled(`import * as all from "~icons/lucide";\n`)).toThrow(
      /import named icons: import \{ \w+ \} from "~icons\/lucide"/,
    );
  });
});

describe("transform(): icon imports", () => {
  it("compiles the imports and the JSX that uses them", () => {
    const { code } = transform(
      FILE,
      `import { House } from "~icons/lucide";\nexport default function P() { return <House class="h" />; }\n`,
    );
    expect(code).toContain("__fastIcon(");
    expect(code).not.toContain("~icons/");
  });

  it("passes the icon options through", () => {
    const { code } = transform(FILE, `import { House } from "~icons/lucide";\n`, {
      icons: { defaultClass: "icon" },
    });
    expect(code).toContain('"class":"icon"');
  });

  it("works with the SSR target", () => {
    const { code, ssrFallback } = transform(
      FILE,
      `import { House } from "~icons/lucide";\nexport default function P() { return <div><House /></div>; }\n`,
      { ssr: true },
    );
    expect(ssrFallback).toBeUndefined();
    expect(code).toContain("__fastIcon(");
  });
});
