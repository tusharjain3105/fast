import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateTest, type SavedCall, testFileFor, writeTest } from "../src/studio/test-file";

function call(over: Partial<SavedCall> = {}): SavedCall {
  return {
    module: "server/todos.server.ts",
    name: "addTodo",
    args: ["Buy milk"],
    cookie: "user=ada",
    profile: "ada",
    status: 200,
    value: { id: 4, title: "Buy milk", done: false, createdAt: "2026-10-10T00:00:00.000Z" },
    rollback: false,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// PRD-82 Task 4: a Playground call becomes a bun test
// ---------------------------------------------------------------------------
describe("generateTest() — the source", () => {
  it("names the test by condition and outcome", () => {
    expect(generateTest(call()).title).toBe("addTodo as ada: answers 200");
    expect(generateTest(call({ profile: "Anonymous", cookie: null, status: 401 })).title).toBe(
      "addTodo as Anonymous: answers 401",
    );
  });

  it("calls through the endpoint with the profile's cookie, and matches the stable fields", () => {
    const { block } = generateTest(call());
    expect(block).toContain(
      'const res = await app.call("server/todos.server.ts", "addTodo", ["Buy milk"], { cookie: "user=ada" });',
    );
    expect(block).toContain("expect(res.status).toBe(200);");
    expect(block).toContain('expect(res.value).toMatchObject({ title: "Buy milk", done: false });');
    // Ids and timestamps change on every run.
    expect(block).not.toContain('"id"');
    expect(block).not.toContain("createdAt");
  });

  it("asserts the error of a refused call", () => {
    const { block } = generateTest(call({ status: 401, value: undefined, error: "Unauthorized" }));
    expect(block).toContain('expect(res.error).toBe("Unauthorized");');
  });

  it("rolls back a dry run's writes in the test too", () => {
    const { header, block } = generateTest(call({ rollback: true }));
    expect(header).toContain('import db from "../db/index";');
    expect(block).toContain('{ cookie: "user=ada", rollback: db }');
  });

  it("points the tester at the routes directory only when routesDir moves it", () => {
    expect(generateTest(call()).header).toContain(
      'createRpcTester({ root: join(import.meta.dir, "..") });',
    );
    expect(generateTest(call(), "pages").header).toContain(
      'createRpcTester({ root: join(import.meta.dir, ".."), routesDir: "pages" });',
    );
  });

  it("matches a primitive value exactly", () => {
    expect(generateTest(call({ value: 3 })).block).toContain("expect(res.value).toEqual(3);");
  });
});

describe("writeTest() — into the app's tests/", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-studio-test-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("puts a module's tests beside each other, named after it", () => {
    expect(testFileFor("server/todos.server.ts")).toBe("tests/todos.server.test.ts");
  });

  it("creates the file, then appends to it", () => {
    const first = writeTest(root, call());
    expect(first).toEqual({ file: "tests/todos.server.test.ts", created: true });
    writeTest(
      root,
      call({ profile: "Anonymous", cookie: null, status: 401, error: "Unauthorized" }),
    );
    const source = readFileSync(join(root, first.file), "utf8");
    expect(source.match(/createRpcTester/g)).toHaveLength(2); // the import and the one call
    expect(source).toContain('it("addTodo as ada: answers 200"');
    expect(source).toContain('it("addTodo as Anonymous: answers 401"');
  });

  it("adds the db import when a later test needs it", () => {
    writeTest(root, call());
    writeTest(root, call({ profile: "ada (dry run)", rollback: true }));
    expect(readFileSync(join(root, "tests/todos.server.test.ts"), "utf8")).toContain(
      'import db from "../db/index";',
    );
  });

  it("refuses a test with the same name", () => {
    writeTest(root, call());
    expect(() => writeTest(root, call())).toThrow("already has a test named");
  });

  it("refuses a module path that leaves the project", () => {
    expect(() => writeTest(root, call({ module: "../../etc/x.server.ts" }))).toThrow(
      "inside the project",
    );
    expect(existsSync(join(root, "tests"))).toBe(false);
  });
});
