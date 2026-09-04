import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "..");
const CLI = join(APP, "..", "..", "packages", "cli", "src", "index.ts");
const DIST = join(APP, ".fast", "dist");

/**
 * What reaches the browser in a production build.
 *
 * Every other bundle assertion in this repo runs against the dev server. That
 * gap hid a total breakage: `fast build` failed for every app in the repo with
 * `EISDIR`, so the production path had never once been exercised, and when it
 * was fixed the client bundle turned out to contain the entire SQL layer.
 *
 * Two checks here, and the order matters.
 *
 * The first is an invariant rather than a list: no symbol exported by any
 * `*.server.ts` module may appear in client output. That is derived from the
 * source at test time, so a new server module is covered the moment it exists,
 * with nobody remembering to update a denylist.
 *
 * The second is a small list of things that must never appear regardless of
 * which module they came from: SQL, the session secret, the driver.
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
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full, match));
    else if (match(entry)) found.push(full);
  }
  return found;
}

function build(): void {
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: APP });
  if (result.exitCode !== 0) {
    throw new Error(
      `fast build failed (${result.exitCode}):\n${result.stderr.toString()}\n${result.stdout.toString()}`,
    );
  }
}

// One build for the whole file; it is the slow part.
build();

const clientFiles = walk(join(DIST, "client"), (f) => f.endsWith(".js"));
const clientSource = clientFiles.map((f) => ({ file: f, code: readFileSync(f, "utf8") }));

/** Export names of every `*.server.ts` module in the app. */
function serverModuleExports(): { module: string; names: string[] }[] {
  const modules = walk(APP, (f) => /\.server\.(ts|tsx)$/.test(f)).filter(
    (f) => !f.includes("node_modules") && !f.includes(".fast"),
  );
  const transpiler = new Bun.Transpiler({ loader: "tsx" });
  return modules.map((module) => ({
    module,
    names: [...transpiler.scan(readFileSync(module, "utf8")).exports].filter(
      (n) => n !== "default",
    ),
  }));
}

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
    expect(serverModuleExports().length).toBeGreaterThan(0);
  });
});

describe("no server module reaches the client bundle", () => {
  /**
   * Checked on content, not on names.
   *
   * The stand-ins have to declare the same export names for the importing
   * module to link, so asserting the names are absent fails on the stub itself.
   * What must be absent is the implementation, and a module's own string
   * literals are a good proxy for it: SQL, table names, secrets and messages
   * all fall out without anyone maintaining a list.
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

  /**
   * Literals that appear anywhere in the app's client-side source.
   *
   * "application/json" and "Content-Type" live in a server module and in the
   * browser's fetch helper alike, so their presence in a client chunk says
   * nothing. Subtracting them leaves the literals that only a server module
   * has: its SQL, its table names, its messages.
   */
  const clientSideLiterals = new Set(
    walk(APP, (f) => /\.(ts|tsx)$/.test(f))
      .filter(
        (f) =>
          !f.includes("node_modules") &&
          !f.includes(".fast") &&
          !/\.server\.(ts|tsx)$/.test(f) &&
          !f.includes(`${"/"}tests${"/"}`),
      )
      .flatMap((f) => literalsIn(readFileSync(f, "utf8"))),
  );

  function distinctiveStrings(source: string): string[] {
    return literalsIn(source).filter((l) => !clientSideLiterals.has(l));
  }

  for (const { module } of serverModuleExports()) {
    const short = module.slice(APP.length + 1);
    const strings = distinctiveStrings(readFileSync(module, "utf8"));

    it(`keeps the body of ${short} out of client output`, () => {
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

    it(`replaces ${short} with a stand-in rather than dropping the import`, () => {
      // Absence of the body could equally mean the bundler removed the module
      // entirely and the import now resolves to nothing. The stub proves the
      // replacement path ran.
      const stubbed = clientSource.some(
        ({ code }) => code.includes("serverOnly") && code.includes("server-only"),
      );
      expect(stubbed).toBe(true);
    });
  }
});

describe("nothing server-shaped reaches the client bundle", () => {
  const forbidden: { what: string; pattern: RegExp }[] = [
    { what: "SQL", pattern: /\bSELECT\s+[\w*]/i },
    { what: "INSERT statements", pattern: /\bINSERT\s+(OR\s+\w+\s+)?INTO\b/i },
    { what: "schema table names", pattern: /\bFROM\s+(riffs|users|reactions|hashtags)\b/i },
    { what: "the sqlite driver", pattern: /bun:sqlite/ },
    { what: "the session secret", pattern: /riffline-dev-only-secret/ },
    { what: "the password hash column", pattern: /password_hash/ },
    { what: "argon2 hashing", pattern: /Bun\.password/ },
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
  it("emits the server-only stand-in helper into the client build", () => {
    // Absence of server code could equally mean the page never imported it.
    // The stub's presence proves the replacement happened rather than the
    // import having quietly disappeared.
    const hasStub = clientSource.some(({ code }) => code.includes("server-only"));
    expect(hasStub).toBe(true);
  });

  it("keeps the pages themselves in the bundle", () => {
    // A build that emitted nothing would pass every check above.
    const hasPageCode = clientSource.some(({ code }) => code.includes("hashtags-table"));
    expect(hasPageCode).toBe(true);
  });
});
