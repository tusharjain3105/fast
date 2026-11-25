import { describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { linkFixturePackages } from "../../../tests/e2e/link-fixture-packages";
import { builtEntryFile, builtModuleFile } from "./helpers/client-build";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const APP = join(REPO, "tests", "e2e", "fixture-app");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const DIST = join(APP, ".fast", "dist");

/**
 * What reaches the browser in a production build, checked on the e2e fixture.
 * Moved here from apps/riffline when the demo apps were removed.
 *
 * Every other bundle assertion in this repo runs against the dev server. That
 * gap once hid a total breakage: `fast build` failed for every app with
 * `EISDIR`, so the production path had never been exercised, and when it was
 * fixed the client bundle turned out to contain the entire SQL layer.
 *
 * Two checks, and the order matters. The first is an invariant rather than a
 * list: no string distinctive to a `*.server.ts` module may appear in client
 * output, derived from the source at test time so a new server module is covered
 * the moment it exists. The second is a short list of things that must never
 * appear whichever module they came from.
 */

function walk(dir: string, match: (f: string) => boolean): string[] {
  const found: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full, match));
    else if (match(entry)) found.push(full);
  }
  return found;
}

linkFixturePackages(REPO);
// One build for the whole file; it is the slow part.
const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: APP });
if (built.exitCode !== 0) {
  throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
}

const clientFiles = walk(join(DIST, "client"), (f) => f.endsWith(".js"));
const clientSource = clientFiles.map((f) => ({ file: f, code: readFileSync(f, "utf8") }));
const serverModules = walk(APP, (f) => /\.server\.(ts|tsx)$/.test(f)).filter(
  (f) => !f.includes(".fast"),
);

describe("production build", () => {
  it("produces client output at all", () => {
    // If this fails, every assertion below is vacuously true.
    expect(clientFiles.length).toBeGreaterThan(0);
  });

  it("emits a server bundle", () => {
    expect(walk(join(DIST, "server"), (f) => f.endsWith(".js")).length).toBeGreaterThan(0);
  });

  it("finds at least one .server module to check", () => {
    // Guards the invariant below against silently testing nothing.
    expect(serverModules.length).toBeGreaterThan(0);
  });
});

describe("no server module reaches the client bundle", () => {
  /**
   * Checked on content, not on names. The stand-ins declare the same export
   * names so the importing module links; what must be absent is the
   * implementation, and a module's own string literals are a good proxy for it.
   */
  function literalsIn(source: string): string[] {
    const literals = source.match(/(["'`])((?:\\.|(?!\1)[^\\])*?)\1/g) ?? [];
    return (
      literals
        .map((l) => l.slice(1, -1))
        .filter((l) => l.length >= 12)
        // Import specifiers are shared with the stand-in by design.
        .filter((l) => !l.startsWith(".") && !l.startsWith("@"))
    );
  }

  // Literals client-side source has too say nothing about a leak.
  const clientSideLiterals = new Set(
    walk(APP, (f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => !f.includes(".fast") && !/\.server\.(ts|tsx)$/.test(f))
      .flatMap((f) => literalsIn(readFileSync(f, "utf8"))),
  );

  for (const module of serverModules) {
    const short = module.slice(APP.length + 1);
    const strings = literalsIn(readFileSync(module, "utf8")).filter(
      (l) => !clientSideLiterals.has(l),
    );

    it(`keeps the body of ${short} out of client output`, () => {
      expect(strings.length).toBeGreaterThan(0);
      const leaks: string[] = [];
      for (const literal of strings) {
        for (const { file, code } of clientSource) {
          if (code.includes(literal)) {
            leaks.push(`${JSON.stringify(literal.slice(0, 50))} in ${file.slice(DIST.length + 1)}`);
          }
        }
      }
      expect(leaks).toEqual([]);
    });
  }
});

describe("nothing server-shaped reaches the client bundle", () => {
  const forbidden: { what: string; pattern: RegExp }[] = [
    { what: "SQL", pattern: /\bSELECT\s+[\w*?]/i },
    { what: "INSERT statements", pattern: /\bINSERT\s+(OR\s+\w+\s+)?INTO\b/i },
    { what: "the sqlite driver", pattern: /bun:sqlite/ },
    { what: "an unwrapped server helper", pattern: /SECRET_HELPER_MARKER_MUST_NOT_SHIP/ },
  ];

  for (const { what, pattern } of forbidden) {
    it(`contains no ${what}`, () => {
      const hits = clientSource
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});

describe("the stubbing mechanism actually ran", () => {
  it("emits the server-only stand-in into the client build", () => {
    // Absence of server code could equally mean the page never imported it.
    expect(clientSource.some(({ code }) => code.includes("server-only"))).toBe(true);
  });

  it("keeps the pages themselves in the bundle", () => {
    // A build that emitted nothing would pass every check above.
    expect(clientSource.some(({ code }) => code.includes("rpc-call"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// PRD-164: a .md import ships as compiled JSX. The parser, the sanitizer's slot
// markers and the Markdown source stay at build time.
// ---------------------------------------------------------------------------
describe("no Markdown parser in client output", () => {
  it("ships the compiled document", () => {
    // The fixture's markdown-post.md, as the text of its compiled paragraph.
    expect(clientSource.some(({ code }) => code.includes("Why the best developer tools"))).toBe(
      true,
    );
  });

  const forbidden: { what: string; pattern: RegExp }[] = [
    { what: "Bun.markdown", pattern: /\bmarkdown\.(react|html|render)\b/ },
    { what: "the Markdown source", pattern: /\*\*restraint\*\*|\| Tool \| Noise \|/ },
    { what: "the frontmatter source", pattern: /title: Designing Quiet Interfaces/ },
    { what: "the sanitizer's slot markers", pattern: /md-slot/ },
    { what: "the raw HTML's script", pattern: /__mdScriptRan/ },
  ];
  for (const { what, pattern } of forbidden) {
    it(`contains no ${what}`, () => {
      const hits = clientSource
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// PRD-85: dev source tags never reach a build, client or server. The server
// bundle is what `fast start` renders with, so its HTML would carry them too.
// ---------------------------------------------------------------------------
describe("no dev source tags in build output", () => {
  const serverSource = walk(join(DIST, "server"), (f) => f.endsWith(".js")).map((f) => ({
    file: f,
    code: readFileSync(f, "utf8"),
  }));
  // An attribute with a value, as markup (`data-fast-src="x"`) or as a props key
  // (`"data-fast-src": "x"`). The server bundle carries the compiler's source,
  // whose template `data-fast-src="${...}` is the code that emits tags, not a tag.
  const devOnly: { what: string; pattern: RegExp }[] = [
    { what: "data-fast-src", pattern: /data-fast-src["']?\s*[:=]\s*["'`][^"'`$]/ },
    { what: "data-fast-c", pattern: /data-fast-c["']?\s*[:=]\s*["'`][^"'`$]/ },
    { what: "component id strings", pattern: /\.tsx#[A-Za-z_$]/ },
  ];

  for (const { what, pattern } of devOnly) {
    it(`contains no ${what}`, () => {
      const hits = [...clientSource, ...serverSource]
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// PRD-85 task 2: the live bridge (actions, traces, highlight) is dev-only. Its strings in
// client output would mean the bridge, or a dev hook into the rpc client or router, shipped.
// ---------------------------------------------------------------------------
describe("no live bridge in client output", () => {
  const devOnly: { what: string; pattern: RegExp }[] = [
    { what: "the reactivity socket path", pattern: /__studio\/reactivity/ },
    { what: "the trace header read", pattern: /X-Fast-Trace/i },
    { what: "the fast-trace meta tag", pattern: /fast-trace/ },
    { what: "the hydrate measure", pattern: /fast:hydrated/ },
    { what: "the live recorder's tab key", pattern: /__fast_tab/ },
  ];

  for (const { what, pattern } of devOnly) {
    it(`contains no ${what}`, () => {
      const hits = clientSource
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// PRD-85 task 3: the mini studio is dev-only. Neither the client code nor a pre-rendered
// page of a build carries it, its error overlay hand-off or the editor endpoint.
// ---------------------------------------------------------------------------
describe("no mini studio in build output", () => {
  const pages = walk(join(DIST, "static"), (f) => f.endsWith(".html")).map((f) => ({
    file: f,
    code: readFileSync(f, "utf8"),
  }));
  const devOnly: { what: string; pattern: RegExp; source: string }[] = [
    { what: "its host", pattern: /__fast-mini-studio/, source: "devtools/mini/index.ts" },
    { what: "its entry", pattern: /startMiniStudio/, source: "devtools/mini/index.ts" },
    { what: "its module path", pattern: /devtools\/mini\//, source: "../../cli/src/index.ts" },
    { what: "the editor endpoint", pattern: /api\/open/, source: "devtools/mini/index.ts" },
    {
      what: "the overlay hand-off",
      pattern: /__fastServerFailure/,
      source: "devtools/mini/index.ts",
    },
  ];

  it("has pre-rendered pages to look in", () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  for (const { what, pattern, source } of devOnly) {
    it(`contains no ${what}`, () => {
      // The pattern does find it where it lives, so an empty result means something.
      expect(
        pattern.test(readFileSync(join(REPO, "packages", "core", "src", source), "utf8")),
      ).toBe(true);
      const hits = [...clientSource, ...pages]
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// fast build <path> lays out its output the same wherever it is run from.
// In this file because every build here writes the same .fast/ directory, and
// test files run in parallel.
// ---------------------------------------------------------------------------
describe("fast build: output layout", () => {
  // Where the page's boot script asks for it: /.fast/dist/client-entry-<hash>.js,
  // served from the client output directory.
  function entryBuilt(): boolean {
    const file = builtEntryFile(APP);
    return file !== null && file.startsWith(join(DIST, "client", ".fast", "dist", "client-entry-"));
  }

  function buildFrom(cwd: string): void {
    rmSync(join(APP, ".fast"), { recursive: true, force: true });
    const result = Bun.spawnSync(["bun", CLI, "build", APP], { cwd });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
  }

  it("puts the boot script where the page loads it, run from the app", () => {
    buildFrom(APP);
    expect(entryBuilt()).toBe(true);
  }, 120_000);

  it("puts it in the same place when run from a directory above the app", () => {
    // Bun lays outputs out relative to the working directory, so a build run
    // from the repo root used to nest every file under tests/e2e/fixture-app/,
    // and a built app served no client code.
    buildFrom(REPO);
    expect(entryBuilt()).toBe(true);
    expect(
      builtModuleFile(APP, "routes/index.tsx")?.startsWith(join(DIST, "client", "routes")),
    ).toBe(true);
  }, 120_000);

  it("builds from a directory outside the app, with the app's own tsconfig", () => {
    // Bun applies a file's tsconfig only when the file sits under the directory
    // the process started in. From anywhere else every page compiled with
    // React's JSX runtime and the build failed with "Cannot find package 'react'".
    const elsewhere = mkdtempSync(join(tmpdir(), "fast-build-elsewhere-"));
    try {
      buildFrom(elsewhere);
      expect(entryBuilt()).toBe(true);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  }, 120_000);

  it("resolves a relative app path against where it was run from", () => {
    // The re-run starts in the app, so a relative path must be resolved first.
    rmSync(join(APP, ".fast"), { recursive: true, force: true });
    const result = Bun.spawnSync(["bun", CLI, "build", "e2e/fixture-app"], {
      cwd: join(REPO, "tests"),
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(entryBuilt()).toBe(true);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// PRD-160 task 1: strict render tracking (request-reads.ts: the strict recorders, the
// fetch wrapper, the probe installer) decides render modes on the server only. The
// browser keeps the probe's call sites, each a null check, and nothing else of it.
// ---------------------------------------------------------------------------
describe("no strict render tracking in client output", () => {
  const serverOnly: { what: string; pattern: RegExp }[] = [
    { what: "the tracked run timeout", pattern: /FAST_TRACKED_RUN_TIMEOUT/ },
    { what: "the timeout message", pattern: /tracked run did not settle/ },
    { what: "the strict request.url read", pattern: /["']request\.url["']/ },
    { what: "the cookie read records", pattern: /cookie write "/ },
  ];

  for (const { what, pattern } of serverOnly) {
    it(`contains no ${what}`, () => {
      const hits = clientSource
        .filter(({ code }) => pattern.test(code))
        .map(({ file }) => file.slice(DIST.length + 1));
      expect(hits).toEqual([]);
    });
  }
});
