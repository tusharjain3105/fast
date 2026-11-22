import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { isInvalidConfig, resolvedConfigRows, validateFastConfig } from "../src/config";
import { withoutDevTags } from "./helpers/dev-tags";
import { parseScripts, uncovered } from "./helpers/inline-blocks";

// PRD-144 task 1: `preferences` in fast.config.ts, refused when wrong, and the head script
// fast dev and fast start put first in every page's <head>, covered by the CSP.

// The point of one case: a name apply reads but does not define.
declare const outerTable: Record<string, string>;

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const EXAMPLE = `import { defineConfig } from "@fast/core/config";
export default defineConfig({
  preferences: {
    theme: { values: ["light", "dark"], default: "system",
             system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" } },
    fontScale: { type: "number", min: 0.8, max: 1.6, step: 0.05, default: 1, target: { cssVar: "--font-scale" } },
    density: { values: ["comfortable", "compact"], default: "comfortable",
               apply: (value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px") },
  },
});
`;

const PAGES: Record<string, string> = {
  "routes/_layout.tsx": `import "./app.css";\nexport default function Layout({ children }) { return <div>{children}</div>; }\n`,
  "routes/app.css": `[data-theme="dark"] body { background: #000; }\n`,
  // Declared ssr: the per-request page; a page reading only a preference is static by default.
  "routes/live.tsx":
    `import { preference } from "@fast/core";\n` +
    `export const renderMode = "ssr";\n` +
    `export default function Live() { const theme = preference("theme"); return <p id="t">{String(theme.value)}</p>; }\n`,
  "routes/still.tsx":
    `export const renderMode = "static";\n` +
    `export default function Still() { return <main><p>still</p></main>; }\n`,
  "routes/fresh.tsx":
    `export const renderMode = "isr";\nexport const revalidate = 60;\n` +
    `export default function Fresh() { return <main><p>fresh</p></main>; }\n`,
  "routes/partial.tsx":
    `import { Dynamic } from "@fast/core";\nexport const renderMode = "ppr";\n` +
    `export default function Partial() { return <main><Dynamic fallback={<i>wait</i>}><b>hole</b></Dynamic></main>; }\n`,
};

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-preferences-")));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

function writeApp(name: string, config: string | null, pages = PAGES): string {
  const dir = join(root, name);
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(pages)) write(rel, body);
  if (config !== null) write("fast.config.ts", config);
  return dir;
}

function runCli(args: string[], cwd: string): { code: number; stdout: string; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd, timeout: 90_000 });
  const stdout = result.stdout.toString();
  return { code: result.exitCode ?? -1, stdout, output: stdout + result.stderr.toString() };
}

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(dir: string, command: "start" | "dev"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) out += decoder.decode(chunk);
  };
  const reading = Promise.all([read(proc.stdout), read(proc.stderr)]);
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

interface Page {
  headers: Headers;
  html: string;
  scriptSrc: string[];
  styleSrc: string[];
}

async function get(origin: string, path: string, cookie?: string): Promise<Page> {
  const response = await fetch(origin + path, cookie === undefined ? {} : { headers: { cookie } });
  expect(response.status).toBe(200);
  const policy = new Map<string, string[]>();
  for (const part of (response.headers.get("content-security-policy") ?? "").split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name !== undefined && name !== "") policy.set(name, sources);
  }
  return {
    headers: response.headers,
    html: withoutDevTags(await response.text()),
    scriptSrc: policy.get("script-src") ?? [],
    styleSrc: policy.get("style-src") ?? [],
  };
}

function headOf(html: string): string {
  return html.slice(html.indexOf("<head>") + "<head>".length, html.indexOf("</head>"));
}

function htmlTag(html: string): string {
  return /<html[^>]*>/.exec(html)?.[0] ?? "";
}

function sha256(text: string): string {
  return `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
}

// The head script: the first script in <head>, after the charset meta and the colour-scheme
// meta, before any stylesheet; covered by the policy by `how`.
function expectHeadScript(page: Page, how: "hash" | "nonce"): void {
  const head = headOf(page.html).trimStart();
  expect(head).toMatch(
    /^<meta charset="UTF-8"><meta name="color-scheme" content="light dark"><script data-fast-prefs="[^"<>]+"( nonce="[^"]+")?>\(function\(\)\{/,
  );
  const script = parseScripts(page.html).blocks.find((block) =>
    block.content.includes("__fastPrefs"),
  );
  expect(script).toBeDefined();
  const scriptAt = head.indexOf("__fastPrefs");
  for (const stylesheet of ["<link", "<style"]) {
    const at = head.indexOf(stylesheet);
    if (at !== -1) expect(at).toBeGreaterThan(scriptAt);
  }
  if (how === "hash") {
    expect(script?.nonce).toBeNull();
    expect(page.scriptSrc).toContain(sha256(script?.content ?? ""));
  } else {
    expect(script?.nonce).not.toBeNull();
    expect(page.scriptSrc).toContain(`'nonce-${script?.nonce ?? ""}'`);
  }
  expect(uncovered(page.html, { scriptSrc: page.scriptSrc, styleSrc: page.styleSrc })).toEqual([]);
  expect(page.headers.get("vary") ?? "").not.toContain("Cookie");
}

function messageOf(preferences: unknown): string {
  try {
    validateFastConfig({ preferences }, root);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

const THEME = {
  values: ["light", "dark"],
  default: "system",
  system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
};

// ---------------------------------------------------------------------------
// Task 1: refused at load when wrong
// ---------------------------------------------------------------------------

describe("validateFastConfig(): the preferences block", () => {
  it("accepts the PRD's example and every target form", () => {
    expect(
      messageOf({
        theme: THEME,
        fontScale: {
          type: "number",
          min: 0.8,
          max: 1.6,
          step: 0.05,
          default: 1,
          target: { cssVar: "--font-scale" },
        },
        density: {
          values: ["comfortable", "compact"],
          default: "comfortable",
          apply: (value: string, html: HTMLElement) => html.style.setProperty("--row-h", value),
        },
        accent: {
          type: "string",
          pattern: /#[0-9a-f]{6}/i,
          default: "#336699",
          target: "data-accent",
        },
        layout: { values: ["wide", "narrow"], default: "wide", target: { class: "" } },
      }),
    ).toBe("");
  });

  const REFUSED: [string, unknown, string][] = [
    ["not an object", ["theme"], "preferences must be an object"],
    ["a name that is not one", { "my theme": THEME }, 'preferences."my theme": a name is a letter'],
    ["an entry that is not an object", { theme: "dark" }, "preferences.theme must be an object"],
    [
      "an unknown field, with a suggestion",
      { theme: { ...THEME, valuse: [] } },
      'unknown key "preferences.theme.valuse". Did you mean "values"?',
    ],
    ["neither values nor type", { theme: { default: "x" } }, "preferences.theme needs values"],
    [
      "values and type",
      { theme: { values: ["a"], type: "number", min: 0, max: 1, default: "a" } },
      "preferences.theme has both values and type",
    ],
    [
      "an unknown type",
      { theme: { type: "date", default: "x" } },
      'preferences.theme.type must be "number" or "string"',
    ],
    ["empty values", { theme: { values: [], default: "x" } }, "preferences.theme.values must list"],
    [
      "a value with a space",
      { theme: { values: ["a b"], default: "a b" } },
      'preferences.theme.values has "a b"',
    ],
    [
      "system in values",
      { theme: { ...THEME, values: ["light", "dark", "system"] } },
      '"system" is not a value to list',
    ],
    ["a missing default", { theme: { values: ["a"] } }, "preferences.theme.default is required"],
    [
      "a default not in values",
      { theme: { values: ["a"], default: "b" } },
      'preferences.theme.default must be one of "a", not "b"',
    ],
    [
      "system default without system",
      { theme: { values: ["a"], default: "system" } },
      'preferences.theme.default is "system" but preferences.theme.system is not set',
    ],
    [
      "a system outcome not allowed",
      { theme: { ...THEME, system: { ...THEME.system, match: "black" } } },
      'preferences.theme.system.match must be one of "light", "dark", not "black"',
    ],
    [
      "a system without a query",
      { theme: { ...THEME, system: { match: "dark", else: "light" } } },
      "preferences.theme.system.query must be a media query",
    ],
    [
      "min not below max",
      { n: { type: "number", min: 2, max: 1, default: 1 } },
      "preferences.n.min must be below preferences.n.max",
    ],
    [
      "a step that is not positive",
      { n: { type: "number", min: 0, max: 1, step: 0, default: 0 } },
      "preferences.n.step must be a positive number",
    ],
    [
      "a number default off step",
      { n: { type: "number", min: 0, max: 1, step: 0.25, default: 0.3 } },
      "preferences.n.default must be a number from 0 to 1 in steps of 0.25, not 0.3",
    ],
    [
      "values on a number",
      { n: { type: "number", min: 0, max: 1, default: 0, pattern: /x/ } },
      "preferences.n.pattern is for a string preference",
    ],
    [
      "a pattern that is not a RegExp",
      { s: { type: "string", pattern: "x", default: "x" } },
      "preferences.s.pattern must be a RegExp",
    ],
    [
      "a stateful pattern",
      { s: { type: "string", pattern: /x/g, default: "x" } },
      "preferences.s.pattern cannot have the g or y flag",
    ],
    [
      "a multiline pattern",
      { s: { type: "string", pattern: /x/m, default: "x" } },
      "preferences.s.pattern cannot have the m flag",
    ],
    [
      "a string default failing the pattern",
      { s: { type: "string", pattern: /[a-z]+/, default: "X1" } },
      "preferences.s.default must match preferences.s.pattern",
    ],
    [
      "an event handler attribute",
      { theme: { ...THEME, target: "onclick" } },
      'preferences.theme.target cannot be "onclick"',
    ],
    [
      "a style attribute",
      { theme: { ...THEME, target: "style" } },
      'preferences.theme.target cannot be "style"',
    ],
    [
      "an attribute that is not a name",
      { theme: { ...THEME, target: "data theme" } },
      "preferences.theme.target must be an attribute name",
    ],
    [
      "a class target on a number",
      { n: { type: "number", min: 0, max: 1, default: 0, target: { class: "n-" } } },
      "preferences.n.target { class } needs values",
    ],
    [
      "a CSS variable without --",
      { n: { type: "number", min: 0, max: 1, default: 0, target: { cssVar: "size" } } },
      'preferences.n.target.cssVar must be a custom property such as "--size"',
    ],
    [
      "apply that is not a function",
      { theme: { ...THEME, apply: "x" } },
      "preferences.theme.apply must be a function",
    ],
    [
      "apply that reads an outer variable",
      { theme: { ...THEME, apply: (value: string) => console.log(outerTable[value]) } },
      'preferences.theme.apply is not self-contained: it uses "outerTable"',
    ],
    [
      "apply that is async",
      { theme: { ...THEME, apply: async (value: string) => value } },
      "preferences.theme.apply is not self-contained: it cannot be an async function",
    ],
    [
      "apply that holds a closing script tag",
      {
        theme: {
          ...THEME,
          apply: (value: string, html: HTMLElement) => html.setAttribute("x", `</script>${value}`),
        },
      },
      "preferences.theme.apply cannot contain",
    ],
    [
      "two preferences on one attribute",
      { theme: THEME, mode: { values: ["a"], default: "a", target: "data-theme" } },
      'preferences.mode.target writes "data-theme", which preferences.theme writes too',
    ],
    [
      "two preferences on one CSS variable",
      {
        a: { type: "number", min: 0, max: 1, default: 0, target: { cssVar: "--x" } },
        b: { type: "number", min: 0, max: 1, default: 0, target: { cssVar: "--x" } },
      },
      'preferences.b.target writes "--x", which preferences.a writes too',
    ],
    [
      "a CSS variable value that could break out of its declaration",
      { font: { values: ["serif", "a;b"], default: "serif", target: { cssVar: "--font" } } },
      'preferences.font.values has "a;b": a CSS variable value cannot hold',
    ],
    [
      "a CSS variable string default that could break out of its declaration",
      { font: { type: "string", pattern: /.*/, default: "a/*b", target: { cssVar: "--font" } } },
      "preferences.font.default must match preferences.font.pattern",
    ],
    [
      "two preferences following prefers-color-scheme",
      { theme: THEME, scheme: { ...THEME } },
      "only one preference can follow prefers-color-scheme",
    ],
  ];

  for (const [what, preferences, message] of REFUSED) {
    it(`refuses ${what}`, () => {
      expect(messageOf(preferences)).toContain(message);
    });
  }

  it("warns on a pattern with nested quantifiers, and still loads it", () => {
    const warned: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]): void => {
      warned.push(args.map(String).join(" "));
    };
    try {
      expect(messageOf({ slow: { type: "string", pattern: /(a+)+b/, default: "ab" } })).toBe("");
      expect(
        messageOf({ quick: { type: "string", pattern: /[a-z]+(-[a-z]+)?/, default: "ab" } }),
      ).toBe("");
    } finally {
      console.warn = original;
    }
    expect(warned.length).toBe(1);
    expect(warned[0]).toContain("preferences.slow.pattern has nested quantifiers");
  });

  it("warns on an alternation inside a repeated group, not on a plain one", () => {
    const warned: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]): void => {
      warned.push(args.map(String).join(" "));
    };
    try {
      expect(messageOf({ alt: { type: "string", pattern: /(a|a)*b/, default: "b" } })).toBe("");
      expect(
        messageOf({ plain: { type: "string", pattern: /(light|dark)/, default: "dark" } }),
      ).toBe("");
    } finally {
      console.warn = original;
    }
    expect(warned.length).toBe(1);
    expect(warned[0]).toContain("preferences.alt.pattern");
  });

  it("fast config shows the block, apply and patterns readable", () => {
    const rows = resolvedConfigRows({
      preferences: {
        theme: {
          ...THEME,
          apply: (value: string, html: HTMLElement) => html.setAttribute("x", value),
        },
        s: { type: "string", pattern: /[a-z]+/i, default: "x" },
      },
    });
    const row = rows.find((candidate) => candidate.key === "preferences");
    expect(row?.source).toBe("file");
    const shown = JSON.stringify(row?.value);
    expect(shown).toContain('"apply":"(value, html) => html.setAttribute(\\"x\\", value)"');
    expect(shown).toContain('"pattern":"/[a-z]+/i"');
  });
});

// ---------------------------------------------------------------------------
// Task 1: the head script in every render mode
// ---------------------------------------------------------------------------

describe("fast dev and fast start: the preferences head script", () => {
  let dir = "";
  beforeAll(() => {
    dir = writeApp("example", EXAMPLE);
  });

  async function expectEveryMode(origin: string): Promise<void> {
    for (const path of ["/still", "/fresh", "/partial"]) {
      const page = await get(origin, path);
      expectHeadScript(page, "hash");
      // A cached page is one document for everyone: a cookie changes none of its bytes.
      const withCookie = await get(origin, path, "fast-pref-theme=dark");
      expect(htmlTag(withCookie.html)).toBe('<html lang="en">');
      const hashes = (list: string[]): string[] => list.filter((s) => s.startsWith("'sha256-"));
      expect(hashes(withCookie.scriptSrc)).toEqual(hashes(page.scriptSrc));
    }
    const ssr = await get(origin, "/live");
    expectHeadScript(ssr, "nonce");
    expect(htmlTag(ssr.html)).toBe(
      '<html lang="en" data-density="comfortable" style="--font-scale:1">',
    );
    const chosen = await get(
      origin,
      "/live",
      "fast-pref-theme=dark; fast-pref-fontScale=1.25; fast-pref-density=compact",
    );
    expect(htmlTag(chosen.html)).toBe(
      '<html lang="en" data-theme="dark" data-density="compact" style="color-scheme:dark;--font-scale:1.25">',
    );
    expect(chosen.html).toMatch(/<p id="t"[^>]*>(?:<!--[^>]*-->)?dark</);
    const tampered = await get(
      origin,
      "/live",
      'fast-pref-theme="><script>; fast-pref-fontScale=9; fast-pref-density=%E0%A4%A',
    );
    expect(htmlTag(tampered.html)).toBe(htmlTag(ssr.html));
    expect(tampered.html).toMatch(/<p id="t"[^>]*>(?:<!--[^>]*-->)?system</);
  }

  it("fast dev", async () => {
    const dev = await serve(dir, "dev");
    try {
      await expectEveryMode(dev.origin);
    } finally {
      await dev.stop();
    }
  }, 90_000);

  it("fast start, the pre-rendered page included", async () => {
    const built = runCli(["build"], dir);
    expect(built.output).not.toContain("error");
    expect(built.code).toBe(0);
    const start = await serve(dir, "start");
    try {
      await expectEveryMode(start.origin);
    } finally {
      await start.stop();
    }
  }, 120_000);
});

describe("a cached page that reads a preference: one document for every visitor", () => {
  const read = `import { preference } from "@fast/core";\n`;
  const shown = `<p id="t">{String(preference("theme").value)}</p>`;
  const CACHED: Record<string, string> = {
    "routes/fresh.tsx":
      read +
      `export const renderMode = "isr";\nexport const revalidate = 60;\n` +
      `export default function Fresh() { return <main>${shown}</main>; }\n`,
    "routes/partial.tsx":
      read +
      `import { Dynamic } from "@fast/core";\nexport const renderMode = "ppr";\n` +
      `export default function Partial() { return <main>${shown}<Dynamic fallback={<i>wait</i>}><b>hole</b></Dynamic></main>; }\n`,
    "routes/still.tsx":
      read +
      `export const renderMode = "static";\n` +
      `export default function Still() { return <main>${shown}</main>; }\n`,
  };

  // A fresh page's first visitor carries a cookie; the next has none. Both get the default.
  async function expectDefault(server: Server, paths: string[]): Promise<void> {
    for (const path of paths) {
      const first = await get(server.origin, path, "fast-pref-theme=dark");
      expect([path, first.headers.get("x-fast-cache")]).not.toEqual([path, "BYPASS"]);
      expect([path, first.html]).toEqual([
        path,
        expect.stringMatching(/<p id="t"[^>]*>(?:<!--[^>]*-->)?system</),
      ]);
      const next = await get(server.origin, path);
      expect([path, next.html]).toEqual([
        path,
        expect.stringMatching(/<p id="t"[^>]*>(?:<!--[^>]*-->)?system</),
      ]);
    }
    expect(server.output()).not.toContain("fast-pref-theme");
  }

  it("fast dev: isr and ppr", async () => {
    const dev = await serve(writeApp("cached-dev", EXAMPLE, CACHED), "dev");
    try {
      await expectDefault(dev, ["/fresh", "/partial"]);
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast start: isr, ppr and the built static page", async () => {
    const dir = writeApp("cached-start", EXAMPLE, CACHED);
    expect(runCli(["build"], dir).code).toBe(0);
    const start = await serve(dir, "start");
    try {
      await expectDefault(start, ["/fresh", "/partial", "/still"]);
    } finally {
      await start.stop();
    }
  }, 120_000);
});

describe("fast start: an ssr page's <html> from a cookie holding replacement patterns", () => {
  it("writes $', $`, $& and $$ as they are, and leaves the head intact", async () => {
    const config = `export default { preferences: { nick: { type: "string", pattern: /.*/, default: "x" } } };\n`;
    const dir = writeApp("dollar", config, {
      "routes/plain.tsx": `export const renderMode = "ssr";\nexport default function Plain() { return <p>plain</p>; }\n`,
    });
    expect(runCli(["build"], dir).code).toBe(0);
    const start = await serve(dir, "start");
    try {
      for (const value of ["$'", "$`", "$&", "a$$b"]) {
        const page = await get(
          start.origin,
          "/plain",
          `fast-pref-nick=${encodeURIComponent(value)}`,
        );
        expect(htmlTag(page.html)).toBe(
          `<html lang="en" data-nick="${value.replace("&", "&amp;")}">`,
        );
        expect(page.html.match(/<html/g)?.length).toBe(1);
        expect(headOf(page.html).trimStart().startsWith('<meta charset="UTF-8"><script')).toBe(
          true,
        );
      }
    } finally {
      await start.stop();
    }
  }, 120_000);
});

describe("an app without preferences: nothing emitted", () => {
  it("fast dev and fast start serve no head script and no colour-scheme meta", async () => {
    const pages = {
      ...PAGES,
      "routes/live.tsx": `export default function Live() { return <p>live</p>; }\n`,
    };
    const dir = writeApp("none", null, pages);
    const check = async (origin: string): Promise<void> => {
      for (const path of ["/live", "/still", "/fresh", "/partial"]) {
        const page = await get(origin, path, "fast-pref-theme=dark");
        expect(page.html).not.toContain("__fastPrefs");
        expect(page.html).not.toContain("color-scheme");
        expect(htmlTag(page.html)).toBe('<html lang="en">');
      }
    };
    const dev = await serve(dir, "dev");
    try {
      await check(dev.origin);
    } finally {
      await dev.stop();
    }
    expect(runCli(["build"], dir).code).toBe(0);
    const start = await serve(dir, "start");
    try {
      await check(start.origin);
    } finally {
      await start.stop();
    }
  }, 120_000);
});

describe("fast dev and fast build: apply checked at load", () => {
  it("exit 1 naming the key path and the outer variable", () => {
    const dir = writeApp(
      "outer-apply",
      `const heights = { compact: "28px" };\n` +
        `export default { preferences: { density: { values: ["compact"], default: "compact",\n` +
        `  apply: (value, html) => html.style.setProperty("--row-h", heights[value]) } } };\n`,
    );
    for (const command of ["build", "dev"]) {
      const result = runCli([command, "--port", "0"], dir);
      expect(result.code).toBe(1);
      expect(result.output).toContain(
        'preferences.density.apply is not self-contained: it uses "heights"',
      );
    }
  }, 90_000);
});

// ---------------------------------------------------------------------------
// Task 3: the Preferences docs page
// ---------------------------------------------------------------------------

describe("docs: the Preferences page", () => {
  const page = (): string =>
    readFileSync(join(REPO, "docs", "rendering", "preferences.mdx"), "utf8");

  it("has the five reference sections and the rules the code enforces", () => {
    const text = page();
    for (const heading of [
      "## API",
      "## Why",
      "## How to use",
      "## Compared with",
      "## Examples",
    ]) {
      expect(text).toContain(`\n${heading}\n`);
    }
    for (const fact of [
      "fast-pref-<name>",
      "SameSite=Lax",
      ":root:not([data-theme])",
      "self-contained",
      ".applied",
      "1 KB",
      "250 bytes",
      "PRD-140",
      "preferences.",
    ]) {
      expect([fact, text.includes(fact)]).toEqual([fact, true]);
    }
  });

  it("is linked from the docs index and from fast.config.ts's reference", () => {
    expect(readFileSync(join(REPO, "docs", "README.md"), "utf8")).toContain(
      "[preferences](rendering/preferences.mdx)",
    );
    expect(readFileSync(join(REPO, "docs", "tooling", "config.mdx"), "utf8")).toContain(
      "../rendering/preferences.mdx",
    );
  });
});
