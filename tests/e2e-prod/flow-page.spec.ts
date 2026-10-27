// PRD-150 task 1 (U1) on a built app: fast build replaces the flow module with a
// handle, fast start renders the visitor's run on first paint.
import { expect, test } from "@playwright/test";

test("after a reload, the built app serves the run's real step", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(msg.text());
  });
  await page.goto("/flow-page");
  await expect(page.getByTestId("flow-step")).toHaveText("Start");

  await page.request.get("/api/flow-page?name=Grace");
  const res = await page.reload();
  const html = (await res?.text()) ?? "";
  expect(html).toContain("Grace");
  expect(html).not.toContain("Start</h1>");
  await expect(page.getByTestId("flow-step")).toHaveText("Details for Grace");
  await page.getByTestId("flow-click").click();
  await expect(page.getByTestId("flow-click")).toHaveText("clicked 1");
  expect(problems).toEqual([]);
});
