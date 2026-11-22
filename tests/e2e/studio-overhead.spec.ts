// PRD-85 task 5, NFR "Cheap": a click in the fixture app costs at most 1 ms more with Studio on
// (mini studio shown, bridge recording, Studio open, X-ray off) than with `studio: false`.
//
// Two copies of the fixture app, one per config, each with its own `fast dev`, so the two
// differ only in fast.config.ts and neither races the suite's server for the fixture's .fast/.
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const REPO = resolve(__dirname, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FIXTURE = join(__dirname, "fixture-app");

const WARM_UP = 20;
const ROUNDS = 5;
const CLICKS_PER_ROUND = 10; // 50 measured clicks per config
const BUDGET_MS = 1;
// Above this 1-minute load the numbers measure the machine, not Studio.
const MAX_LOAD = 8;
const LOAD_WAIT_MS = 180_000;

interface DevServer {
  origin: string;
  stop: () => Promise<void>;
}

function copyFixture(studioOff: boolean): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-overhead-")));
  cpSync(FIXTURE, dir, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !source.startsWith(join(FIXTURE, ".fast")),
  });
  if (studioOff) {
    const config = join(dir, "fast.config.ts");
    const before = readFileSync(config, "utf8");
    const after = before.replace(
      'validation: "optional",',
      'validation: "optional",\n  studio: false,',
    );
    if (after === before) throw new Error("fixture fast.config.ts changed shape; update this spec");
    writeFileSync(config, after);
  }
  return dir;
}

async function startDev(dir: string): Promise<DevServer> {
  const proc: ChildProcess = spawn("bun", [CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  proc.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  proc.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const exited = new Promise<void>((done) => proc.once("exit", () => done()));
  const stop = async (): Promise<void> => {
    proc.kill();
    await exited;
  };
  const deadline = Date.now() + 30_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await new Promise((wait) => setTimeout(wait, 50));
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  return { origin, stop };
}

async function interactive(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).not.toHaveText("0", { timeout: 500 });
  }).toPass({ timeout: 20_000 });
}

/**
 * Times `count` clicks in the page: from dispatch to the next task, so the handler, the DOM
 * patch and every microtask after it (the bridge's MutationObserver included) are inside the
 * measure. Between clicks it waits four frames, so each click opens a fresh action, as a
 * person's clicks do, and the frame-batched bridge work of one never lands in the next.
 */
function clickTimes(page: Page, count: number): Promise<number[]> {
  return page.evaluate(async (n) => {
    const button = document.querySelector('[data-testid="increment"]') as HTMLButtonElement;
    const channel = new MessageChannel();
    const nextTask = (): Promise<void> =>
      new Promise((done) => {
        channel.port1.onmessage = () => done();
        channel.port2.postMessage(null);
      });
    // A frame, or 100 ms if the browser has stopped painting this page, so a run never hangs.
    const frame = (): Promise<void> =>
      new Promise((done) => {
        const timer = setTimeout(done, 100);
        requestAnimationFrame(() => {
          clearTimeout(timer);
          done();
        });
      });
    const frames = async (k: number): Promise<void> => {
      for (let i = 0; i < k; i++) await frame();
    };
    const times: number[] = [];
    for (let i = 0; i < n; i++) {
      await frames(4);
      const start = performance.now();
      button.click();
      await nextTask();
      times.push(performance.now() - start);
    }
    return times;
  }, count);
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function quietMachine(): Promise<number> {
  const deadline = Date.now() + LOAD_WAIT_MS;
  while (loadavg()[0] >= MAX_LOAD && Date.now() < deadline) {
    await new Promise((wait) => setTimeout(wait, 5_000));
  }
  return loadavg()[0];
}

test.describe("Studio click overhead", () => {
  const dirs: string[] = [];
  const servers: DevServer[] = [];

  test.afterAll(async () => {
    await Promise.all(servers.map((server) => server.stop()));
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  test("Studio on, X-ray off: a click costs at most 1 ms more than with studio: false", async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const onDir = copyFixture(false);
    const offDir = copyFixture(true);
    dirs.push(onDir, offDir);
    // Each server is registered as it comes up, so afterAll stops it even when the other fails.
    const started = (server: DevServer): DevServer => {
      servers.push(server);
      return server;
    };
    const [on, off] = await Promise.all([
      startDev(onDir).then(started),
      startDev(offDir).then(started),
    ]);

    // One context each: a page in its own window is never a background tab, whose frames the
    // browser would throttle.
    const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext()));
    const [onPage, offPage, studioPage] = await Promise.all(contexts.map((c) => c.newPage()));
    // ⌥F hides the mini studio per browser; a fresh context has it shown.
    await onPage.goto(on.origin);
    await expect(onPage.locator("#__fast-mini-studio")).toBeAttached();
    await interactive(onPage);
    await offPage.goto(off.origin);
    await interactive(offPage);
    // Positive control: the two pages really differ in Studio, and nothing else.
    const devtools = (page: Page): Promise<boolean> =>
      page.evaluate(() => (window as { __FAST_DEVTOOLS__?: boolean }).__FAST_DEVTOOLS__ === true);
    expect(await onPage.locator("[data-fast-src]").count()).toBeGreaterThan(0);
    expect(await devtools(onPage)).toBe(true);
    expect(await offPage.locator("#__fast-mini-studio").count()).toBe(0);
    expect(await offPage.locator("[data-fast-src]").count()).toBe(0);
    expect(await devtools(offPage)).toBe(false);
    // "With Studio open": Studio's own page is listening to the dev server.
    await studioPage.goto(`${on.origin}/__studio`);

    const load = await quietMachine();
    if (load >= MAX_LOAD) {
      const reason = `1-minute load ${load.toFixed(2)} stayed at or above ${MAX_LOAD}`;
      // In CI an unmeasured NFR is a failure; on a busy laptop it is a visible skip.
      if (process.env.CI !== undefined && process.env.CI !== "") {
        throw new Error(`click overhead not measured: ${reason}`);
      }
      test.info().annotations.push({ type: "NFR not verified", description: reason });
      console.log(`[studio-overhead] NFR "Cheap" NOT verified: ${reason}`);
      test.skip(true, reason);
    }

    for (const page of [onPage, offPage]) await clickTimes(page, WARM_UP);
    const onTimes: number[] = [];
    const offTimes: number[] = [];
    // Interleaved, and the order alternates, so a burst of load lands on both configs alike.
    for (let round = 0; round < ROUNDS; round++) {
      const order = round % 2 === 0 ? ["on", "off"] : ["off", "on"];
      for (const config of order) {
        if (config === "on") onTimes.push(...(await clickTimes(onPage, CLICKS_PER_ROUND)));
        else offTimes.push(...(await clickTimes(offPage, CLICKS_PER_ROUND)));
      }
    }
    await Promise.all(contexts.map((c) => c.close()));

    const added = median(onTimes) - median(offTimes);
    const summary =
      `studio on: median ${median(onTimes).toFixed(3)} ms, p95 ${percentile(onTimes, 95).toFixed(3)} ms; ` +
      `studio: false: median ${median(offTimes).toFixed(3)} ms, p95 ${percentile(offTimes, 95).toFixed(3)} ms; ` +
      `added ${added.toFixed(3)} ms; load ${load.toFixed(2)} (1 min) before, ${loadavg()[0].toFixed(2)} after`;
    test.info().annotations.push({ type: "click overhead", description: summary });
    console.log(`[studio-overhead] ${summary}`);
    expect(onTimes).toHaveLength(ROUNDS * CLICKS_PER_ROUND);
    expect(added, summary).toBeLessThanOrEqual(BUDGET_MS);
  });
});
