import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRoutes } from "../../src/router/scanner";

// PRD-88 FR4: the scan notes which handlers never read body, so the server leaves their
// request stream alone.

const ROOT = join(process.cwd(), "temp-pages-body-reads");
let caseId = 0;
let DIR = ROOT;

function fixture(files: Record<string, string>): void {
  DIR = join(ROOT, `case-${++caseId}`);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(DIR, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
}

afterEach(() => rmSync(ROOT, { recursive: true, force: true }));

describe("scanRoutes(): handlers that ignore the body", () => {
  it("lists the methods proven not to read body, and only those", async () => {
    fixture({
      "upload.ts": [
        "export async function POST({ request }) { return (await request.formData()).size; }",
        "export function PUT(ctx) { return ctx.params; }",
        "export function PATCH({ body }) { return body; }",
        "export function DELETE(ctx) { return ctx.body; }",
        "export const OPTIONS = wrap((ctx) => ctx);",
        "export function GET() { return 1; }",
      ].join("\n"),
    });
    const [entry] = await scanRoutes(DIR);
    expect(entry?.ignoresBody).toEqual(["POST", "PUT"]);
  });

  it("merges the lists of two files serving one path", async () => {
    fixture({
      "a/index.ts": "export function POST() { return 1; }",
      "b.ts": 'export const path = "/a";\nexport function PUT(ctx) { return helper(ctx); }',
    });
    const [entry] = await scanRoutes(DIR);
    expect(entry?.ignoresBody).toEqual(["POST"]);
  });
});
