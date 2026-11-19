import { describe, expect, it } from "bun:test";

import { rewriteImportMeta } from "../src/binary-paths";

describe("rewriteImportMeta() (PRD-152)", () => {
  it("points an app module's import.meta paths at the app folder found at runtime", () => {
    const out = rewriteImportMeta(
      "const a = import.meta.dir; const b = import.meta.dirname; const c = import.meta.path;\n" +
        "const d = import.meta.filename; const e = import.meta.url; const f = import.meta.main;",
      "db/index.ts",
    );
    expect(out).not.toContain("import.meta.dir;");
    expect(out).toContain('const a = (globalThis.__FAST_APP_DIR__ + "/db");');
    expect(out).toContain('const b = (globalThis.__FAST_APP_DIR__ + "/db");');
    expect(out).toContain('const c = (globalThis.__FAST_APP_DIR__ + "/db/index.ts");');
    expect(out).toContain('const d = (globalThis.__FAST_APP_DIR__ + "/db/index.ts");');
    expect(out).toContain('const e = ("file://" + globalThis.__FAST_APP_DIR__ + "/db/index.ts");');
    // Anything else on import.meta is left alone.
    expect(out).toContain("const f = import.meta.main;");
  });

  it("a module at the app's root gets the app folder itself", () => {
    expect(rewriteImportMeta("x(import.meta.dir)", "fast.config.ts")).toBe(
      'x((globalThis.__FAST_APP_DIR__ + ""))',
    );
  });

  it("leaves a source without import.meta untouched", () => {
    expect(rewriteImportMeta("export const n = 1;", "a.ts")).toBe("export const n = 1;");
  });
});
