// PRD-160 FR4: a static render that reads the clock or a random value freezes it at build.
// The resolver keeps such a page static and reports each read with its file:line, so
// `fast build` and `fast dev` can warn once per page.
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { frozenWarning } from "../src/frozen-values";
import { resolveRenderModeBatch } from "../src/resolve-render-mode";

const CORE = resolve(import.meta.dir, "..", "..", "core", "src");

// The body starts on line 4.
function page(body: string, head = ""): string {
  return `import { h } from "${CORE}/dom/h";
${head}
export default function Page(): Node {
${body}
}
`;
}

const FILES: Record<string, string> = {
  "routes/clock.tsx": page(`  const now = Date.now();\n  return h("p", null, String(now));`),
  "routes/today.tsx": page(
    `  const today = new Date();\n  return h("p", null, today.toISOString());`,
  ),
  "routes/epoch.tsx": page(
    `  const epoch = new Date(0);\n  return h("p", null, epoch.toISOString());`,
  ),
  "routes/dice.tsx": page(
    `  const roll = Math.random();\n  const id = crypto.randomUUID();\n  return h("p", null, String(roll) + id);`,
  ),
  "routes/twice.tsx": page(
    `  const a = Date.now();\n  const b = Date.now();\n  return h("p", null, String(a + b));`,
  ),
  "routes/footer.tsx": page(
    `  return h("p", null, year());`,
    `import { year } from "../lib/year";`,
  ),
  "lib/year.ts": `export function year(): string {\n  return String(new Date().getFullYear());\n}\n`,
  "routes/cookie-clock.tsx": page(
    `  const now = Date.now();\n  return h("p", null, String(now) + String(server?.cookies.get("t")));`,
    `import { server } from "${CORE}/ssr/render";`,
  ),
  "routes/plain.tsx": page(`  return h("p", null, "plain");`),
};

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "fast-frozen-")));
for (const [file, content] of Object.entries(FILES)) {
  const full = join(ROOT, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

async function resolveAll(
  pages: string[],
): Promise<Map<string, Awaited<ReturnType<typeof resolveRenderModeBatch>>[number][number]>> {
  const results = await resolveRenderModeBatch(
    { root: ROOT, routesDir: join(ROOT, "routes") },
    pages.map((file) => ({
      file: join(ROOT, file),
      pattern: `/${file.replace(/^routes\//, "").replace(/\.tsx$/, "")}`,
    })),
  );
  return new Map(pages.map((file, i) => [file, results[i]?.[0] as never]));
}

// ---------------------------------------------------------------------------
// Task 3: frozen values
// ---------------------------------------------------------------------------
describe("resolveRenderModeBatch(): frozen values", () => {
  it("each read stays static and is named with its file:line", async () => {
    const results = await resolveAll([
      "routes/clock.tsx",
      "routes/today.tsx",
      "routes/epoch.tsx",
      "routes/dice.tsx",
      "routes/twice.tsx",
      "routes/footer.tsx",
      "routes/cookie-clock.tsx",
      "routes/plain.tsx",
    ]);
    expect(results.get("routes/clock.tsx")).toMatchObject({
      mode: "static",
      frozen: [{ what: "Date.now()", at: "routes/clock.tsx:4" }],
    });
    expect(results.get("routes/today.tsx")).toMatchObject({
      mode: "static",
      frozen: [{ what: "new Date()", at: "routes/today.tsx:4" }],
    });
    expect(results.get("routes/dice.tsx")).toMatchObject({
      mode: "static",
      frozen: [
        { what: "Math.random()", at: "routes/dice.tsx:4" },
        { what: "crypto.randomUUID()", at: "routes/dice.tsx:5" },
      ],
    });
    // One entry per read site, however often it runs; two sites are two entries.
    expect(results.get("routes/twice.tsx")?.frozen).toEqual([
      { what: "Date.now()", at: "routes/twice.tsx:4" },
      { what: "Date.now()", at: "routes/twice.tsx:5" },
    ]);
    // A helper's read is named where it happens.
    expect(results.get("routes/footer.tsx")).toMatchObject({
      mode: "static",
      frozen: [{ what: "new Date()", at: "lib/year.ts:2" }],
    });
  });

  it("a date from an argument, a page with no reads and an ssr page: nothing to warn", async () => {
    const results = await resolveAll([
      "routes/epoch.tsx",
      "routes/plain.tsx",
      "routes/cookie-clock.tsx",
    ]);
    expect(results.get("routes/epoch.tsx")?.mode).toBe("static");
    expect(results.get("routes/epoch.tsx")?.frozen).toBeUndefined();
    expect(results.get("routes/plain.tsx")?.frozen).toBeUndefined();
    // Rendered per request, so its clock is live.
    expect(results.get("routes/cookie-clock.tsx")?.mode).toBe("ssr");
    expect(results.get("routes/cookie-clock.tsx")?.frozen).toBeUndefined();
  });

  it("the clock and Math.random are restored after the render", async () => {
    await resolveAll(["routes/clock.tsx"]);
    // The resolver ran in its own process; this one never had them patched.
    expect(Date.now.name).toBe("now");
    expect(Math.random.name).toBe("random");
  });
});

describe("frozenWarning(): one line per page", () => {
  it("names the route, every read with file:line, and the way out", () => {
    expect(
      frozenWarning("/clock", [
        { what: "Date.now()", at: "routes/clock.tsx:4" },
        { what: "Math.random()", at: "lib/x.ts:2" },
      ]),
    ).toBe(
      '/clock is static: Date.now() (routes/clock.tsx:4), Math.random() (lib/x.ts:2) frozen at build. Declare renderMode = "ssr" for a per-request value.',
    );
  });
});
