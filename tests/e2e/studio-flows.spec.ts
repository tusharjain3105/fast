// PRD-151: Studio's Flows panel against the fixture's signup flow under fast dev:
// the graph with live counts, a run's timeline, and operating on the run.
import { expect, type Page, test } from "@playwright/test";

async function startRun(page: Page, email: string): Promise<string> {
  const res = await page.request.get(`/api/signup?email=${encodeURIComponent(email)}&submit=1`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { id: string; state: string };
  expect(body.state).toBe("code");
  return body.id;
}

async function openRun(page: Page, email: string): Promise<void> {
  await page.goto("/__studio#/flows");
  await page.getByRole("searchbox", { name: "Search runs" }).fill(email);
  await page.locator(".run-item", { hasText: email }).click();
  await expect(page.getByRole("region", { name: "Run" })).toContainText(email);
}

test.describe("Studio Flows", () => {
  test("the graph is drawn from the definition with live runs per state", async ({ page }) => {
    await startRun(page, `graph-${Date.now()}@example.com`);
    await page.goto("/__studio");
    const nav = page.getByRole("navigation", { name: "Studio views" });
    await nav.getByRole("link", { name: "Flows", exact: true }).click();
    const graph = page.getByRole("group", { name: "Flow graph" });
    await expect(graph).toBeVisible();
    for (const name of ["email", "code", "done", "expired", "cancelled"]) {
      await expect(graph.locator(`[data-state="${name}"]`)).toBeVisible();
    }
    await expect(graph.locator('[data-state="code"]')).toHaveAttribute("aria-label", /code, [1-9]\d* live run/);
    await expect(graph).toContainText("after 10m");
    await expect(graph).toContainText("after 1h: nudge()");

    // A state lists its runs.
    await graph.locator('[data-state="code"]').click();
    await expect(page.locator(".rail-note", { hasText: "Runs of signup in code." })).toBeVisible();
    await expect(page.locator(".run-item").first()).toContainText("code");
  });

  test("a run's timeline: events, the state change, the effect and pending timers", async ({ page }) => {
    const email = `timeline-${Date.now()}@example.com`;
    await startRun(page, email);
    await openRun(page, email);
    const run = page.getByRole("region", { name: "Run" });
    const timeline = run.getByRole("list", { name: "Timeline" });
    await expect(timeline).toContainText("started");
    await expect(timeline).toContainText("submit");
    await expect(timeline).toContainText("email -> code");
    await expect(timeline).toContainText("effect sendCode()");
    await expect(run.getByRole("list", { name: "Pending timers" })).toContainText("-> email");
    await expect(run.getByRole("list", { name: "Pending timers" })).toContainText("nudge()");
  });

  test("send an event with input: applied, masked in history, recorded by studio", async ({ page }) => {
    const email = `send-${Date.now()}@example.com`;
    await startRun(page, email);
    await openRun(page, email);
    const run = page.getByRole("region", { name: "Run" });
    await run.getByRole("combobox", { name: "Event" }).selectOption("verify");
    await run.getByRole("textbox", { name: "Input JSON" }).fill('{"code":"123456"}');
    await run.getByRole("button", { name: "Send event" }).click();
    await expect(run.getByRole("status")).toContainText("the run is in done");
    const timeline = run.getByRole("list", { name: "Timeline" });
    await expect(timeline).toContainText("code -> done");
    await expect(timeline).toContainText('"code":"[masked]"');
    await expect(timeline).toContainText("by studio");
  });

  test("cancel: the run ends in cancelled, recorded by studio", async ({ page }) => {
    const email = `cancel-${Date.now()}@example.com`;
    await startRun(page, email);
    await openRun(page, email);
    const run = page.getByRole("region", { name: "Run" });
    await run.getByRole("button", { name: "Cancel run" }).click();
    await expect(run.getByRole("status")).toContainText("Cancelled");
    await expect(run.locator(".card-head")).toContainText("cancelled");
    const timeline = run.getByRole("list", { name: "Timeline" });
    await expect(timeline).toContainText("code -> cancelled");
    await expect(timeline.locator(".tl-row").last()).toContainText("by studio");
    await expect(run.getByRole("button", { name: "Cancel run" })).toBeDisabled();
  });
});

test.describe("Studio Mail", () => {
  test("an effect's mail is caught with its run, and links back to the run", async ({ page }) => {
    const email = `mail-${Date.now()}@example.com`;
    const runId = await startRun(page, email);
    await page.goto("/__studio#/mail");
    const list = page.getByRole("complementary", { name: "Caught mail" });
    await expect(list.locator(".mail-item", { hasText: email })).toBeVisible({ timeout: 10_000 });
    await list.locator(".mail-item", { hasText: email }).click();
    const message = page.getByRole("region", { name: "Message" });
    await expect(message).toContainText("Your sign-in code");
    await expect(message).toContainText(email);
    await expect(message).toContainText(runId);
    await expect(message.frameLocator("iframe").locator("strong")).toHaveText("123456");
    await message.getByRole("tab", { name: "Text" }).click();
    await expect(message).toContainText("Your code is 123456");

    await message.getByRole("button", { name: new RegExp(runId) }).click();
    await expect(page).toHaveURL(/#\/flows/);
    await expect(page.getByRole("region", { name: "Run" })).toContainText(runId);
  });
});
