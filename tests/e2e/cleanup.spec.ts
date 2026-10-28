// PRD-141: what a part of the page made goes with it, in the browser. Runs under
// `fast dev` and, through playwright.start.config.ts, against a built app.
import { expect, type Page, test } from "@playwright/test";

function countPolls(page: Page): () => number {
  let polls = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/cleanup/poll") polls++;
  });
  return () => polls;
}

async function ticks(page: Page): Promise<number> {
  return Number(await page.getByTestId("ticks").textContent());
}

// Marks the document, so a test can tell a client navigation from a full load.
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __sameDocument: boolean }).__sameDocument = true;
  });
}

async function sameDocument(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true,
  );
}

test.describe("cleanup on unmount", () => {
  test("closing a branch with a polling query stops its requests", async ({ page }) => {
    const polls = countPolls(page);
    await page.goto("/cleanup");
    // The server-rendered branch, hydrated: its query polls on every tick.
    await expect.poll(polls).toBeGreaterThan(3);

    await page.getByTestId("toggle-poller").click();
    await expect(page.getByTestId("poller")).toHaveCount(0);
    // A request already on its way when the branch closed may still be counted.
    await page.waitForTimeout(300);
    const afterClose = polls();
    const ticksAfterClose = await ticks(page);
    await page.waitForTimeout(1000);
    expect(polls()).toBe(afterClose);
    // The ticker kept running: the query stopped, not its source.
    expect(await ticks(page)).toBeGreaterThan(ticksAfterClose + 3);

    // Opened again on the client, it polls; closed again, it stops.
    await page.getByTestId("toggle-poller").click();
    await expect.poll(polls).toBeGreaterThan(afterClose + 3);
    await page.getByTestId("toggle-poller").click();
    await page.waitForTimeout(300);
    const afterSecondClose = polls();
    await page.waitForTimeout(1000);
    expect(polls()).toBe(afterSecondClose);
  });

  test("navigating away from a page with a channel closes its socket", async ({
    page,
    request,
  }) => {
    const id = `c${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const openOnServer = async (): Promise<number> => {
      const res = await request.get(`/cleanup/channel?id=${id}`, {
        headers: { Accept: "application/json" },
      });
      return ((await res.json()) as { open: number }).open;
    };

    await page.goto(`/cleanup/channel?id=${id}`);
    await expect(page.getByTestId("channel-state")).toHaveText("open");
    await expect.poll(openOnServer).toBe(1);

    await markDocument(page);
    await page.getByTestId("link-home").click();
    await expect(page).toHaveURL(/\/$/);
    expect(await sameDocument(page)).toBe(true);
    await expect.poll(openOnServer).toBe(0);
  });
});
