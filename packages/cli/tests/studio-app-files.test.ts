import { afterAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyChanges, appPath, writeInsideApp } from "../src/studio/app-files";

const dirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-files-")));
  dirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function app(): string {
  const root = tempDir();
  writeFileSync(join(root, "package.json"), "{}");
  mkdirSync(join(root, "routes"));
  return root;
}

// ---------------------------------------------------------------------------
// Links in the way
// ---------------------------------------------------------------------------

describe("applyChanges(): symlinks", () => {
  it("refuses a dangling link at the target, and writes nothing through it", () => {
    const root = app();
    const outside = join(tempDir(), "planted.ts");
    symlinkSync(outside, join(root, "routes", "x.ts"));
    expect(() =>
      applyChanges(root, [{ kind: "create", path: "routes/x.ts", content: "x" }], {
        tool: "t",
        overwrite: true,
      }),
    ).toThrow(/link/);
    expect(existsSync(outside)).toBe(false);
  });

  it("refuses a dangling link as a parent folder", () => {
    const root = app();
    const outside = join(tempDir(), "gone");
    symlinkSync(outside, join(root, "routes", "deep"));
    expect(() =>
      applyChanges(root, [{ kind: "create", path: "routes/deep/a/index.tsx", content: "x" }], {
        tool: "t",
      }),
    ).toThrow(/link/);
    expect(existsSync(outside)).toBe(false);
  });

  it("refuses a link to a folder inside the app too: no link is followed", () => {
    const root = app();
    mkdirSync(join(root, "real"));
    symlinkSync(join(root, "real"), join(root, "routes", "alias"));
    expect(() => appPath(root, "routes/alias/x.ts")).toThrow(/link/);
  });

  it("a plain path inside the app is fine, through a root that is itself reached by a link", () => {
    const real = app();
    const via = join(tempDir(), "via");
    symlinkSync(real, via);
    expect(appPath(via, "routes/a/b.ts")).toBe(join(via, "routes", "a", "b.ts"));
  });
});

describe("writeInsideApp(): a link swapped in after the check", () => {
  it("replaces nothing outside: the write re-checks and refuses", () => {
    const root = app();
    const target = appPath(root, "routes/x.ts");
    // The race: the path was clean when checked, then became a link before the write.
    const outside = join(tempDir(), "victim.ts");
    writeFileSync(outside, "original");
    symlinkSync(outside, target);
    expect(() => writeInsideApp(root, target, "payload")).toThrow(/link/);
    expect(readFileSync(outside, "utf8")).toBe("original");
    expect(lstatSync(target).isSymbolicLink()).toBe(true);
  });

  it("writes through a temp file and leaves none behind", () => {
    const root = app();
    const target = appPath(root, "routes/y.ts");
    writeInsideApp(root, target, "ok");
    expect(readFileSync(target, "utf8")).toBe("ok");
    expect(
      Bun.spawnSync(["ls", "-a", join(root, "routes")])
        .stdout.toString()
        .split("\n")
        .filter((name) => name.includes("tmp")),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Generated code must parse
// ---------------------------------------------------------------------------

describe("applyChanges(): every .ts and .tsx file parses before it is kept", () => {
  it("rolls back the whole batch when one file does not parse", () => {
    const root = app();
    expect(() =>
      applyChanges(
        root,
        [
          { kind: "create", path: "routes/good.ts", content: "export const a = 1;\n" },
          { kind: "create", path: "routes/bad.tsx", content: "export default () => <div>{;\n" },
        ],
        { tool: "t" },
      ),
    ).toThrow(/routes\/bad\.tsx/);
    expect(existsSync(join(root, "routes", "good.ts"))).toBe(false);
    expect(existsSync(join(root, "routes", "bad.tsx"))).toBe(false);
  });

  it("other files are not parsed", () => {
    const root = app();
    applyChanges(root, [{ kind: "create", path: "notes.md", content: "{ not code" }], {
      tool: "t",
    });
    expect(readFileSync(join(root, "notes.md"), "utf8")).toBe("{ not code");
  });
});

// ---------------------------------------------------------------------------
// The provenance ledger
// ---------------------------------------------------------------------------

describe("applyChanges(): provenance", () => {
  it("is written without following a link, and a failure says the files were written", () => {
    const root = app();
    mkdirSync(join(root, ".fast", "studio"), { recursive: true });
    const outside = join(tempDir(), "ledger.json");
    writeFileSync(outside, "untouched");
    symlinkSync(outside, join(root, ".fast", "studio", "provenance.json"));
    expect(() =>
      applyChanges(root, [{ kind: "create", path: "routes/a.ts", content: "export {};\n" }], {
        tool: "t",
      }),
    ).toThrow(/routes\/a\.ts was written/);
    expect(readFileSync(outside, "utf8")).toBe("untouched");
    expect(readFileSync(join(root, "routes", "a.ts"), "utf8")).toBe("export {};\n");
  });

  it("a linked .fast folder gets nothing created through it", () => {
    const root = app();
    const outside = tempDir();
    symlinkSync(outside, join(root, ".fast"));
    expect(() =>
      applyChanges(root, [{ kind: "create", path: "routes/b.ts", content: "export {};\n" }], {
        tool: "t",
      }),
    ).toThrow(/was written/);
    expect(existsSync(join(outside, "studio"))).toBe(false);
  });
});
