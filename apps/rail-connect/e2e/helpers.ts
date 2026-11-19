import { spawnSync } from "node:child_process";

import { expect, type Page } from "@playwright/test";

/** The latest SMS to a number, from the dev-only outbox endpoint. */
export async function latestSms(page: Page, mobile: string): Promise<string> {
  let body = "";
  await expect(async () => {
    const response = await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(mobile)}`);
    const messages = (await response.json()) as { body: string }[];
    body = messages[0]?.body ?? "";
    expect(body).not.toBe("");
  }).toPass({ timeout: 5000 });
  return body;
}

export function codeIn(sms: string): string {
  return /\b(\d{6})\b/.exec(sms)?.[1] ?? "";
}

export async function signInWithPassword(page: Page, mobile: string, next = "/"): Promise<void> {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Mobile number or email").fill(mobile);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${next.replace(/[/?]/g, "\\$&")}$`));
}

export function inDays(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Books one passenger in 3A on 12952 NDLS to BCT, pays, and answers the PNR. */
export async function bookOne(
  page: Page,
  mobile: string,
  daysAhead: number,
  name = "Pnr Tester",
): Promise<string> {
  await signInWithPassword(page, mobile, "/");
  await page.goto(`/book/12952?date=${inDays(daysAhead)}&from=NDLS&to=BCT&cls=3A&quota=GN`);
  await page.getByLabel("Name", { exact: true }).first().fill(name);
  await page.getByLabel("Age").first().fill("44");
  await page.getByLabel("Gender").first().selectOption("F");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page).toHaveURL(/\/gateway\/pi_/);
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
  await expect(page.getByTestId("booking-status")).toHaveText("CONFIRMED");
  return page.url().split("/").at(-1) ?? "";
}

/**
 * Runs a navigation and waits until the new page hydrates: the root layout marks <html> once it
 * mounts (Fast's own sign is a development console line). A client-side navigation keeps the
 * mark, and needs no wait: the browser rendered that page itself.
 */
export async function untilHydrated(page: Page, navigation: () => Promise<unknown>): Promise<void> {
  await navigation();
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "true");
}

const appDir = new URL("..", import.meta.url).pathname;
const cli = new URL("../../../packages/cli/src/index.ts", import.meta.url).pathname;

/** One row of a read-only query on the app's database (Playwright runs on Node, not Bun). */
export function sqlRow<T>(sql: string, ...params: (string | number)[]): T | null {
  const script = `const { Database } = require("bun:sqlite");
const [sql, ...params] = JSON.parse(process.argv[1]);
const row = new Database(process.env.RAIL_DB ?? "db/app.db", { readonly: true }).query(sql).get(...params);
process.stdout.write(JSON.stringify(row ?? null));`;
  const result = spawnSync("bun", ["-e", script, JSON.stringify([sql, ...params])], {
    cwd: appDir,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`query failed: ${result.stderr}`);
  return JSON.parse(result.stdout) as T | null;
}

/** The live run id of `flow` under `key`, read from the app's store. */
export function runIdOf(flow: string, key: string): string {
  const row = sqlRow<{ id: string }>(
    "SELECT id FROM fast_flow_runs WHERE flow = ? AND run_key = ? AND ended_at IS NULL",
    flow,
    key,
  );
  if (row === null) throw new Error(`no live ${flow} run for ${key}`);
  return row.id;
}

/** `fast flows advance`: moves a run's timers earlier, as a developer would from the terminal. */
export function advanceRun(runId: string, duration: string): void {
  const result = spawnSync("bun", [cli, "flows", "advance", runId, duration], {
    cwd: appDir,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`fast flows advance failed: ${result.stderr}`);
}
