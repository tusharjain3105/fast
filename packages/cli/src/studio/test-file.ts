// Playground "Save as test" (PRD-82 task 4): a call becomes a bun test that
// goes through the endpoint with @fast/core/testing, written to the app's tests/.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, normalize, relative } from "node:path";

export interface SavedCall {
  module: string;
  name: string;
  args: unknown[];
  cookie: string | null;
  /** The profile's name, for the test's title. */
  profile: string;
  status: number;
  value?: unknown;
  error?: string;
  rollback: boolean;
}

// Fields that change on every run; a test that pinned them would fail the second time.
const VOLATILE = /^(id|uuid|.*Id|.*_id|.*At|.*_at|created|updated|timestamp|at)$/;

export function testFileFor(module: string): string {
  return `tests/${basename(module).replace(/\.tsx?$/, "")}.test.ts`;
}

function literal(value: unknown): string {
  return JSON.stringify(value);
}

function stableFields(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !VOLATILE.test(key)));
}

function objectLiteral(value: Record<string, unknown>): string {
  const entries = Object.entries(value).map(
    ([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : literal(k)}: ${literal(v)}`,
  );
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
}

function valueAssertion(value: unknown): string | null {
  if (value === undefined) return null;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const stable = stableFields(value as Record<string, unknown>);
    if (Object.keys(stable).length === 0) return null;
    return `expect(res.value).toMatchObject(${objectLiteral(stable)});`;
  }
  return `expect(res.value).toEqual(${literal(value)});`;
}

/** `routesName` is the app's routes directory; the tester is told when it is not the default. */
export function generateTest(
  call: SavedCall,
  routesName = "routes",
): { title: string; header: string; block: string } {
  const testerOptions =
    routesName === "routes"
      ? 'root: join(import.meta.dir, "..")'
      : `root: join(import.meta.dir, ".."), routesDir: ${literal(routesName)}`;
  const title = `${call.name} as ${call.profile}: answers ${call.status}`;
  const options: string[] = [];
  if (call.cookie !== null) options.push(`cookie: ${literal(call.cookie)}`);
  if (call.rollback) options.push("rollback: db");
  const optionsText = options.length === 0 ? "" : `, { ${options.join(", ")} }`;

  const lines = [
    `const res = await app.call(${literal(call.module)}, ${literal(call.name)}, ${literal(call.args)}${optionsText});`,
    `expect(res.status).toBe(${call.status});`,
  ];
  const assertion = valueAssertion(call.value);
  if (assertion !== null) lines.push(assertion);
  if (call.error !== undefined) lines.push(`expect(res.error).toBe(${literal(call.error)});`);

  const header = [
    'import { join } from "node:path";',
    "",
    'import { expect, it } from "bun:test";',
    "",
    'import { createRpcTester } from "@fast/core/testing";',
    ...(call.rollback ? ['import db from "../db/index";'] : []),
    "",
    "// Through the same endpoint the browser calls, so middleware and context apply.",
    `const app = createRpcTester({ ${testerOptions} });`,
    "",
  ].join("\n");

  const block = [
    `it(${literal(title)}, async () => {`,
    ...lines.map((l) => `  ${l}`),
    "});",
    "",
  ].join("\n");
  return { title, header, block };
}

function assertInside(projectPath: string, module: string): void {
  const rel = relative(projectPath, normalize(join(projectPath, module)));
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("The module must be inside the project.");
  }
}

/** What Save would write, and where, without writing it. */
export function previewTest(
  projectPath: string,
  call: SavedCall,
  routesName = "routes",
): { file: string; exists: boolean; source: string } {
  assertInside(projectPath, call.module);
  const file = testFileFor(call.module);
  const exists = existsSync(join(projectPath, file));
  const { header, block } = generateTest(call, routesName);
  return { file, exists, source: exists ? block : `${header}\n${block}` };
}

export function writeTest(
  projectPath: string,
  call: SavedCall,
  routesName = "routes",
): { file: string; created: boolean } {
  assertInside(projectPath, call.module);
  const file = testFileFor(call.module);
  const path = join(projectPath, file);
  const { title, header, block } = generateTest(call, routesName);

  if (!existsSync(path)) {
    mkdirSync(join(projectPath, "tests"), { recursive: true });
    writeFileSync(path, `${header}\n${block}`);
    return { file, created: true };
  }

  let source = readFileSync(path, "utf8");
  if (source.includes(`it(${literal(title)}`)) {
    throw new Error(`${file} already has a test named "${title}".`);
  }
  if (call.rollback && !source.includes('from "../db/index"')) {
    source = source.replace(
      'import { createRpcTester } from "@fast/core/testing";',
      'import { createRpcTester } from "@fast/core/testing";\nimport db from "../db/index";',
    );
  }
  writeFileSync(path, `${source.replace(/\n*$/, "\n")}\n${block}`);
  return { file, created: false };
}
