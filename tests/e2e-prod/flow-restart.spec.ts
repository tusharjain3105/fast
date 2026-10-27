// PRD-150 task 5 (U10): the server restarts in the middle of a flow and the person notices
// nothing. A second `fast start` of the built fixture, on its own port, is stopped and
// started again around a step; the run is in the database, so the next click works.
import { type ChildProcess, spawn } from "node:child_process";
import { resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { e2ePort } from "../e2e/e2e-port";

const APP = resolve(__dirname, "..", "e2e", "fixture-app");
const CLI = resolve(__dirname, "..", "..", "packages", "cli", "src", "index.ts");
// The suite's own server is on e2ePort(3396); one above stays clear of every other base.
const PORT = e2ePort(3396) + 1;
const ORIGIN = `http://localhost:${PORT}`;

async function up(): Promise<boolean> {
  try {
    return (await fetch(`${ORIGIN}/flow-page`)).ok;
  } catch {
    return false;
  }
}

// Run from the app, so the CLI does not start itself again in it (a child we could not stop).
async function startServer(): Promise<ChildProcess> {
  const server = spawn("bun", [CLI, "start", "--port", String(PORT)], {
    cwd: APP,
    env: { ...process.env, FAST_E2E_ORIGIN: ORIGIN },
    stdio: "ignore",
  });
  await expect.poll(up, { timeout: 30_000, intervals: [200] }).toBe(true);
  return server;
}

async function stopServer(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null) return;
  const exited = new Promise((done) => server.once("exit", done));
  server.kill("SIGTERM");
  await exited;
  await expect.poll(up).toBe(false);
}

function streamOpen(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/wizard" && r.status() === 200,
  );
}

test("U10: a restart between two steps: the page still shows the step and the next click works", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  let server = await startServer();
  const context = await browser.newContext({ baseURL: ORIGIN });
  try {
    const page = await context.newPage();
    await page.goto("/flow-page");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("flow-name").fill("Restart");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Restart");

    await stopServer(server);
    server = await startServer();

    const open = streamOpen(page);
    await page.reload();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Restart");
    await open;
    await page.getByTestId("flow-next").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Restart");
  } finally {
    await context.close();
    await stopServer(server);
  }
});
