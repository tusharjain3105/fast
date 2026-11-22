// PRD-160: in the built fixture, a page that declares no renderMode and reads nothing
// from the request is static: `fast build` pre-rendered it, `fast start` serves the file
// with the static path's headers, and it hydrates. A page reading a cookie and a page
// under the fixture's middleware stay ssr.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const STATIC_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const FIXTURE = join(__dirname, "..", "e2e", "fixture-app");
const RECORD = join(FIXTURE, ".fast", "dist", "render-modes.json");
const REPO = join(__dirname, "..", "..");

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

function recorded(file: string): { mode: string; source: string; reason?: string } | undefined {
  const record = JSON.parse(readFileSync(RECORD, "utf8")) as Record<
    string,
    { mode: string; source: string; reason?: string }
  >;
  return record[file];
}

test.describe("a page with no renderMode", () => {
  test("pure: served from the build with the static path's headers", async ({ request }) => {
    for (const path of ["/auto-static", "/childless", "/control-flow"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["x-fast-cache"], path).toBe("HIT");
      expect(response.headers()["cache-control"], path).toBe(STATIC_CACHE_CONTROL);
    }
    expect(recorded("routes/auto-static/index.tsx")).toEqual({ mode: "static", source: "auto" });
  });

  test("pure: hydrates without replacing the server HTML", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/auto-static");
    await expect(page.getByTestId("auto-click")).toHaveText("0");
    await page.getByTestId("auto-click").click();
    await expect(page.getByTestId("auto-click")).toHaveText("1");
    // A page mounted again in the browser would say "browser".
    await expect(page.getByTestId("auto-rendered-on")).toHaveText("server");
    expect(errors).toEqual([]);
  });

  test("reading a cookie: ssr, rendered for each request", async ({ request }) => {
    const vanilla = await request.get("/auto-static/cookie", {
      headers: { cookie: "flavour=vanilla" },
    });
    expect(vanilla.headers()["x-fast-cache"]).toBeUndefined();
    expect(await vanilla.text()).toContain("vanilla");
    const mint = await request.get("/auto-static/cookie", { headers: { cookie: "flavour=mint" } });
    expect(await mint.text()).toContain("mint");
    expect(recorded("routes/auto-static/cookie.tsx")).toMatchObject({
      mode: "ssr",
      source: "auto",
      reason: 'reads cookie "flavour"',
    });
  });

  test("under the fixture's middleware: ssr", async ({ request }) => {
    const response = await request.get("/groups/login");
    expect(response.status()).toBe(200);
    expect(response.headers()["x-fast-cache"]).toBeUndefined();
    expect(recorded("routes/groups/(auth)/login.tsx")).toMatchObject({
      mode: "ssr",
      reason: "middleware runs per request",
    });
  });
});

// PRD-160 FR3: `fast dev` resolves the same pages to the same modes `fast start` serves
// from the build's record.
test.describe("dev parity", () => {
  test("dev and start agree on every fixture page", async () => {
    test.setTimeout(120_000);
    // Playwright runs under node; the CLI runs under bun, as the configs start it.
    const proc = spawn(
      "bun",
      ["packages/cli/src/index.ts", "dev", "tests/e2e/fixture-app", "--port", "0"],
      { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    const exited = new Promise<void>((done) => proc.once("exit", () => done()));
    try {
      let origin: string | undefined;
      const up = Date.now() + 30_000;
      while (origin === undefined && Date.now() < up) {
        origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
        if (origin === undefined) await new Promise((done) => setTimeout(done, 50));
      }
      expect(origin, out).toBeDefined();
      type Row = { kind: string; filePath: string; renderMode: string; renderModeSource: string };
      let pages: Row[] = [];
      const deadline = Date.now() + 60_000;
      for (;;) {
        const response = await fetch(`${origin}/__studio/api/routes`);
        pages = ((await response.json()) as Row[]).filter((row) => row.kind === "page");
        if (!pages.some((row) => row.renderModeSource === "resolving")) break;
        if (Date.now() > deadline) throw new Error("dev did not finish resolving");
        await new Promise((done) => setTimeout(done, 100));
      }
      const record = JSON.parse(readFileSync(RECORD, "utf8")) as Record<string, { mode: string }>;
      const mismatches: string[] = [];
      let compared = 0;
      for (const row of pages) {
        if (row.renderModeSource !== "auto") continue;
        const file = relative(FIXTURE, row.filePath).split("\\").join("/");
        const built = record[file]?.mode;
        compared++;
        if (built !== row.renderMode)
          mismatches.push(`${file}: dev ${row.renderMode}, start ${built}`);
      }
      expect(compared).toBeGreaterThan(10);
      expect(mismatches).toEqual([]);
    } finally {
      proc.kill();
      await exited;
    }
  });
});
