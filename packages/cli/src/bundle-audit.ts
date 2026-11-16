import { type Dirent, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Checks that server code did not reach the browser bundle.
 *
 * This runs as part of `fast build` rather than living in each app's test
 * suite, because it is a security boundary. An app that forgets to write the
 * test gets no protection, and the framework's own claim that a `.server`
 * module never ships has to be enforced somewhere that every app inherits.
 *
 * Two kinds of check, both earned. A derived invariant catches a leak out of a
 * module carrying the `.server` marker. A denylist catches the more common
 * mistake, which is not marking a module at all: that is how an entire SQL
 * layer reached a production client bundle the first time this was run.
 */

export interface AuditFinding {
  file: string;
  what: string;
  detail: string;
}

export interface DenylistEntry {
  what: string;
  pattern: RegExp;
}

/** Shapes that must never appear in client output, whatever module they came from. */
export const DEFAULT_DENYLIST: readonly DenylistEntry[] = [
  { what: "SQL", pattern: /\bSELECT\s+[\w*]/i },
  { what: "SQL", pattern: /\bINSERT\s+(OR\s+\w+\s+)?INTO\b/i },
  { what: "SQL", pattern: /\bUPDATE\s+\w+\s+SET\b/i },
  { what: "SQL", pattern: /\bDELETE\s+FROM\b/i },
  {
    what: "a schema table reference",
    pattern: /\bFROM\s+[a-z_]{3,}\s+(WHERE|JOIN|ORDER|GROUP|LIMIT)\b/i,
  },
  { what: "the sqlite driver", pattern: /\bbun:sqlite\b/ },
  { what: "password hashing", pattern: /\bBun\.password\b/ },
  { what: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const MIN_LITERAL_LENGTH = 12;

function literalsIn(source: string): string[] {
  const matches = source.match(/(["'`])((?:\\.|(?!\1)[^\\])*?)\1/g) ?? [];
  return (
    matches
      .map((literal) => literal.slice(1, -1))
      .filter((literal) => literal.length >= MIN_LITERAL_LENGTH)
      // Import specifiers are shared with the stand-in by design.
      .filter(
        (literal) => !literal.startsWith(".") && !literal.startsWith("@") && !literal.includes("/"),
      )
  );
}

/**
 * Literals belonging to a server module and to nothing on the client side.
 *
 * Subtracting the client's own literals is what keeps `"application/json"` and
 * `"Content-Type"` from being reported: they live in both, so finding one in a
 * chunk says nothing. What remains is the module's SQL, its table names and its
 * messages, with nobody maintaining a list.
 */
export function distinctiveLiterals(source: string, clientSideLiterals: Set<string>): string[] {
  return literalsIn(source).filter((literal) => !clientSideLiterals.has(literal));
}

export interface AuditInput {
  clientFiles: { file: string; code: string }[];
  serverModules: { module: string; literals: string[] }[];
  extraDenylist?: readonly DenylistEntry[];
  /**
   * Denylist categories this project accepts in client output, by `what`.
   *
   * A documentation site is the honest case: its pages contain `bun:sqlite`
   * and SQL because they teach them, and a check that reads string content
   * cannot tell a code sample from a real query. Opting out is deliberately
   * per-category and recorded in the project's package.json, so a reviewer can
   * see what an app has excused and why.
   */
  allow?: readonly string[];
}

export function auditClientBundle(input: AuditInput): AuditFinding[] {
  const findings: AuditFinding[] = [];

  for (const { module, literals } of input.serverModules) {
    for (const literal of literals) {
      for (const { file, code } of input.clientFiles) {
        if (code.includes(literal)) {
          findings.push({
            file,
            what: `code from ${module}`,
            detail: literal.length > 60 ? `${literal.slice(0, 60)}...` : literal,
          });
        }
      }
    }
  }

  const allowed = new Set(input.allow ?? []);
  for (const { what, pattern } of [...DEFAULT_DENYLIST, ...(input.extraDenylist ?? [])]) {
    if (allowed.has(what)) continue;
    for (const { file, code } of input.clientFiles) {
      const match = pattern.exec(code);
      if (match !== null) {
        findings.push({ file, what, detail: match[0].slice(0, 60) });
      }
    }
  }

  return findings;
}

// ---------------------------------------------------------------------------
// Gathering the inputs from a built project
// ---------------------------------------------------------------------------

function walk(dir: string, match: (file: string) => boolean): string[] {
  const found: string[] = [];
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    // The listing's own types, so a file the audit skips (a .env that a sandbox will not let
    // the build read) is never stat'd. Only a symlink needs a stat, to follow it.
    let isDirectory = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      // A dangling symlink (a workspace link whose package was deleted) has nothing to audit.
      const stats = statSync(full, { throwIfNoEntry: false });
      if (!stats) continue;
      isDirectory = stats.isDirectory();
    }
    if (isDirectory) found.push(...walk(full, match));
    else if (match(entry.name)) found.push(full);
  }
  return found;
}

const SKIP = [`${"node_modules"}`, ".fast", "dist", "test-results"];

/** Collects the audit inputs for a project whose client build is at `clientDir`. */
export function collectAuditInput(
  projectDir: string,
  clientDir: string,
  allow: readonly string[] = [],
): AuditInput {
  const clientFiles = walk(clientDir, (f) => f.endsWith(".js")).map((file) => ({
    file: file.slice(clientDir.length + 1),
    code: readFileSync(file, "utf8"),
  }));

  const sources = walk(projectDir, (f) => /\.(ts|tsx)$/.test(f)).filter(
    (f) => !SKIP.some((skip) => f.includes(`${skip}/`)),
  );

  const serverPaths = sources.filter((f) => /\.server\.(ts|tsx)$/.test(f));
  const clientSideLiterals = new Set(
    sources
      .filter((f) => !serverPaths.includes(f) && !f.includes("/tests/"))
      .flatMap((f) => literalsIn(readFileSync(f, "utf8"))),
  );

  const serverModules = serverPaths.map((module) => ({
    module: module.slice(projectDir.length + 1),
    literals: distinctiveLiterals(readFileSync(module, "utf8"), clientSideLiterals),
  }));

  return { clientFiles, serverModules, allow };
}

/** Reads `fast.bundleAudit.allow` from a project's package.json. */
export function readAuditAllowList(projectDir: string): string[] {
  try {
    const pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")) as {
      fast?: { bundleAudit?: { allow?: string[] } };
    };
    return pkg.fast?.bundleAudit?.allow ?? [];
  } catch {
    return [];
  }
}

/** Formats findings for a build failure. */
export function formatFindings(findings: AuditFinding[]): string {
  const lines = [
    `Server code reached the client bundle in ${findings.length} place(s):`,
    "",
    ...findings.map((f) => `  ${f.file}\n    ${f.what}: ${f.detail}`),
    "",
    "A module that must not reach the browser belongs behind a .server.ts",
    "filename, which the client build replaces with throwing stand-ins.",
  ];
  return lines.join("\n");
}
