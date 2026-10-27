// PRD-150 task 1 (U1): a refresh lands on the run's real step, already rendered by
// the server, and hydration adopts it.
import { expect, type Page, test } from "@playwright/test";

function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "warning" || msg.type() === "error") problems.push(msg.text());
  });
  return problems;
}

test.describe("flow.use(): the first paint is the run's real step", () => {
  test("no run yet: the initial step", async ({ page }) => {
    const res = await page.goto("/flow-page");
    expect(await res?.text()).toContain("Start</h1>");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
  });

  test("after a reload: the server's HTML already shows the current step", async ({ page }) => {
    const problems = watchProblems(page);
    await page.goto("/flow-page");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");

    const moved = await page.request.get("/api/flow-page?name=Grace");
    expect(moved.status()).toBe(200);

    const res = await page.reload();
    const html = (await res?.text()) ?? "";
    // In the served HTML itself: no first step, no flash, no loading state.
    expect(html).toContain("Details for");
    expect(html).toContain("Grace");
    expect(html).not.toContain("Start</h1>");
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Grace");

    // Hydration adopted the page: its handlers work and nothing complained.
    await page.getByTestId("flow-click").click();
    await expect(page.getByTestId("flow-click")).toHaveText("clicked 1");
    expect(problems).toEqual([]);
  });

  test("a client navigation renders the step from the server partial", async ({ page }) => {
    const problems = watchProblems(page);
    await page.request.get("/api/flow-page?name=Linus");
    await page.goto("/flow-page/from");
    const partial = page.waitForResponse((r) => r.url().includes("/__fast/nav/flow-page"));
    await page.getByTestId("to-flow").click();
    expect((await partial).status()).toBe(200);
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Linus");
    expect(problems).toEqual([]);
  });
});
