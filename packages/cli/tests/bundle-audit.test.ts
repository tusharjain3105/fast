import { describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  auditClientBundle,
  collectAuditInput,
  DEFAULT_DENYLIST,
  distinctiveLiterals,
} from "../src/bundle-audit";

/**
 * The build-time check that server code did not reach the browser.
 *
 * This lives in the build rather than in each app's test suite because it is a
 * security boundary: an app that forgets to write the test gets no protection,
 * and the one app that had it only had it because the leak was found by hand.
 *
 * Two kinds of check, and a negative test in the app suite proves both are
 * needed. The derived invariant catches a leak out of a module that carries the
 * `.server` marker; the denylist catches the more common mistake of not marking
 * one at all.
 */

const clean = [{ file: "client/page-a.js", code: "export function Page(){return 1}" }];

describe("distinctiveLiterals", () => {
  it("keeps a literal that appears only in the server module", () => {
    const found = distinctiveLiterals(`const q = "SELECT * FROM riffs WHERE id = ?";`, new Set());
    expect(found).toContain("SELECT * FROM riffs WHERE id = ?");
  });

  it("drops a literal that also appears in client-side source", () => {
    // "application/json" lives in a server module and in the browser's fetch
    // helper alike, so finding it in a chunk says nothing.
    const shared = new Set(["application/json"]);
    expect(distinctiveLiterals(`const h = "application/json";`, shared)).toEqual([]);
  });

  it("ignores short literals, which collide by chance", () => {
    expect(distinctiveLiterals(`const a = "id"; const b = "ok";`, new Set())).toEqual([]);
  });

  it("ignores import specifiers, which the stand-in shares by design", () => {
    const source = `import { db } from "./database-connection";`;
    expect(distinctiveLiterals(source, new Set())).toEqual([]);
  });
});

describe("auditClientBundle", () => {
  it("reports nothing for a clean bundle", () => {
    expect(auditClientBundle({ clientFiles: clean, serverModules: [] })).toEqual([]);
  });

  it("reports a server module's own literal appearing in client output", () => {
    const findings = auditClientBundle({
      clientFiles: [{ file: "client/page-a.js", code: `q("SELECT * FROM riffs WHERE id = ?")` }],
      serverModules: [
        { module: "lib/db.server.ts", literals: ["SELECT * FROM riffs WHERE id = ?"] },
      ],
    });
    // One leak can trip several rules: the module check and the SQL patterns
    // all fire on the same string. What matters is that the module is named,
    // because that tells the reader which file to move.
    const byModule = findings.filter((f) => f.what.includes("lib/db.server.ts"));
    expect(byModule).toHaveLength(1);
    expect(byModule[0]?.file).toBe("client/page-a.js");
  });

  it("reports SQL regardless of which module it came from", () => {
    // The common mistake is not marking a module at all, so the denylist has to
    // work with no server modules declared.
    const findings = auditClientBundle({
      clientFiles: [{ file: "client/page-b.js", code: `"SELECT id FROM users"` }],
      serverModules: [],
    });
    expect(findings.map((f) => f.what)).toContain("SQL");
  });

  it("reports the sqlite driver", () => {
    const findings = auditClientBundle({
      clientFiles: [{ file: "c.js", code: `import "bun:sqlite"` }],
      serverModules: [],
    });
    expect(findings.length).toBeGreaterThan(0);
  });

  it("reports password hashing", () => {
    const findings = auditClientBundle({
      clientFiles: [{ file: "c.js", code: `await Bun.password.hash(x)` }],
      serverModules: [],
    });
    expect(findings.length).toBeGreaterThan(0);
  });

  it("names every offending file, not just the first", () => {
    const findings = auditClientBundle({
      clientFiles: [
        { file: "a.js", code: `"SELECT id FROM users"` },
        { file: "b.js", code: `"SELECT id FROM users"` },
      ],
      serverModules: [],
    });
    expect(findings.map((f) => f.file).sort()).toEqual(["a.js", "b.js"]);
  });

  it("accepts an extra denylist entry from the app", () => {
    const findings = auditClientBundle({
      clientFiles: [{ file: "c.js", code: `const k = "sk_live_123"` }],
      serverModules: [],
      extraDenylist: [{ what: "a live API key", pattern: /sk_live_/ }],
    });
    expect(findings[0]?.what).toBe("a live API key");
  });

  it("ships a denylist covering the obvious server-only shapes", () => {
    const covered = DEFAULT_DENYLIST.map((d) => d.what).join(" ");
    for (const shape of ["SQL", "sqlite", "password"]) {
      expect(covered.toLowerCase()).toContain(shape.toLowerCase());
    }
  });

  it("does not flag a client file that merely mentions a table-like word", () => {
    // "users" on its own is an ordinary identifier; only a FROM clause is a
    // schema disclosure.
    const findings = auditClientBundle({
      clientFiles: [{ file: "c.js", code: `const users = await fetchUsers()` }],
      serverModules: [],
    });
    expect(findings).toEqual([]);
  });
});

describe("collectAuditInput", () => {
  it("skips a dangling symlink, such as a link left behind by a deleted workspace package", () => {
    const project = mkdtempSync(join(tmpdir(), "fast-audit-"));
    try {
      mkdirSync(join(project, "client"), { recursive: true });
      writeFileSync(join(project, "client", "page.js"), "export const a = 1;");
      writeFileSync(join(project, "page.tsx"), "export const b = 2;");
      symlinkSync(join(project, "gone"), join(project, "dangling"));
      const input = collectAuditInput(project, join(project, "client"));
      expect(input.clientFiles.map((f) => f.file)).toEqual(["page.js"]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it("never stats a file it does not audit, such as a .env file a sandbox will not let it read", () => {
    const project = mkdtempSync(join(tmpdir(), "fast-audit-"));
    const locked = join(project, "locked");
    try {
      mkdirSync(join(project, "client"), { recursive: true });
      writeFileSync(join(project, "client", "page.js"), "export const a = 1;");
      mkdirSync(locked);
      writeFileSync(join(locked, ".env.example"), "SECRET=1\n");
      // Listable but not searchable: its names can be read, a stat of anything in it fails.
      chmodSync(locked, 0o444);
      const input = collectAuditInput(project, join(project, "client"));
      expect(input.clientFiles.map((f) => f.file)).toEqual(["page.js"]);
    } finally {
      chmodSync(locked, 0o755);
      rmSync(project, { recursive: true, force: true });
    }
  });
});
