// PRD-85 FR5: Open in editor, and the file:line a server error card names.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { errorLocation } from "../src/studio/error-location";
import { editorArgv, openInEditor, resolveOpenTarget } from "../src/studio/open-editor";

let root = "";
let outside = "";

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-open-")));
  outside = realpathSync(mkdtempSync(join(tmpdir(), "fast-open-outside-")));
  mkdirSync(join(root, "routes"), { recursive: true });
  writeFileSync(join(root, "routes", "index.tsx"), "export default 1;\n");
  writeFileSync(join(outside, "secret.ts"), "x\n");
  symlinkSync(join(outside, "secret.ts"), join(root, "routes", "escape.ts"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: which editor
// ---------------------------------------------------------------------------

describe("editorArgv(): $FAST_EDITOR, else $EDITOR", () => {
  it("prefers FAST_EDITOR, splits its words, and has none with neither set", () => {
    expect(editorArgv({ FAST_EDITOR: "zed", EDITOR: "vim" })).toEqual(["zed"]);
    expect(editorArgv({ EDITOR: "code -g" })).toEqual(["code", "-g"]);
    expect(editorArgv({ FAST_EDITOR: "  ", EDITOR: "" })).toBeNull();
    expect(editorArgv({})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 3: only paths inside the app
// ---------------------------------------------------------------------------

describe("resolveOpenTarget(): the app's files only", () => {
  it("accepts a project-relative file and a line", () => {
    expect(resolveOpenTarget(root, "routes/index.tsx", 3)).toEqual({
      path: join(root, "routes", "index.tsx"),
      line: 3,
    });
    expect(resolveOpenTarget(root, "routes/index.tsx", undefined)).toEqual({
      path: join(root, "routes", "index.tsx"),
      line: 1,
    });
  });

  it("refuses a file outside the app, through .., an absolute path or a symlink", () => {
    for (const file of [
      "../secret.ts",
      join(outside, "secret.ts"),
      "routes/../../secret.ts",
      "routes/escape.ts",
    ]) {
      expect("error" in resolveOpenTarget(root, file, 1)).toBe(true);
    }
  });

  it("refuses a missing file, a non-string, and a bad line", () => {
    expect("error" in resolveOpenTarget(root, "routes/nope.tsx", 1)).toBe(true);
    expect("error" in resolveOpenTarget(root, 42, 1)).toBe(true);
    expect("error" in resolveOpenTarget(root, "routes/index.tsx", -1)).toBe(true);
    expect("error" in resolveOpenTarget(root, "routes/index.tsx", "3; rm -rf /")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 3: spawned with an argv array, never a shell
// ---------------------------------------------------------------------------

describe("openInEditor()", () => {
  it("runs the editor's words then file:line, as one argv", async () => {
    const runs: string[][] = [];
    const result = await openInEditor(
      root,
      { file: "routes/index.tsx", line: 7 },
      { FAST_EDITOR: "code -g" },
      (argv) => runs.push(argv),
    );
    expect(result).toEqual({ opened: true, file: "routes/index.tsx", line: 7 });
    expect(runs).toEqual([["code", "-g", `${join(root, "routes", "index.tsx")}:7`]]);
  });

  it("with no editor set, says so and runs nothing", async () => {
    const runs: string[][] = [];
    const result = await openInEditor(root, { file: "routes/index.tsx", line: 2 }, {}, (argv) =>
      runs.push(argv),
    );
    expect(result).toEqual({
      opened: false,
      reason: "no-editor",
      file: "routes/index.tsx",
      line: 2,
    });
    expect(runs).toEqual([]);
  });

  it("refuses a path outside the app before running anything", async () => {
    const runs: string[][] = [];
    const result = await openInEditor(
      root,
      { file: "../x", line: 1 },
      { FAST_EDITOR: "code" },
      (argv) => runs.push(argv),
    );
    expect("error" in result).toBe(true);
    expect(runs).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: where a server error was thrown
// ---------------------------------------------------------------------------

describe("errorLocation(): the app's first frame", () => {
  it("names the first stack frame inside the app, project-relative", () => {
    const error = new Error("boom");
    error.stack =
      "Error: boom\n" +
      `    at helper (${root}/node_modules/lib/index.js:4:2)\n` +
      `    at boom (${root}/server/riffs.server.ts:18:9)\n` +
      `    at run (${root}/routes/index.tsx:3:1)`;
    expect(errorLocation(error, root)).toBe("server/riffs.server.ts:18");
  });

  it("reads a frame with a query on its file, and none outside the app", () => {
    const error = new Error("boom");
    error.stack = `Error: boom\n    at ${root}/routes/index.tsx?update=123:5:3`;
    expect(errorLocation(error, root)).toBe("routes/index.tsx:5");
    const elsewhere = new Error("boom");
    elsewhere.stack = "Error: boom\n    at /usr/lib/x.js:1:1";
    expect(errorLocation(elsewhere, root)).toBeNull();
    expect(errorLocation("not an error", root)).toBeNull();
  });
});
