// PRD-136 - <Switch on> / <Match is>: server output, hydration adoption, updates.
import { expect, type Page, test } from "@playwright/test";

// Server HTML is visible before the handlers attach, and a click before that is
// lost. The client logs "Hydrated" when it is done, so wait for it first.
async function gotoHydrated(page: Page, url: string): Promise<void> {
  await page.addInitScript(() => {
    const w = window as Window & { __hydrated?: boolean };
    const origLog = console.log.bind(console);
    console.log = (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("Hydrated")) w.__hydrated = true;
      origLog(...args);
    };
  });
  await page.goto(url);
  await page.waitForFunction(() => (window as Window & { __hydrated?: boolean }).__hydrated);
}

test.describe("Switch on / Match is", () => {
  test("server renders the matching case between switch markers", async ({ request }) => {
    const res = await request.get("/switch-on");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-testid="so-loading"');
    expect(html).not.toContain('data-testid="so-default"');
    expect(html).not.toContain('data-testid="so-error"');
    expect(html).toMatch(/<!--switch:cf\d+-->/);
    expect(html).toMatch(/<!--\/switch:cf\d+:1:/);
  });

  test("hydrates without a warning and swaps cases, the default last", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "warning" || msg.type() === "error") problems.push(msg.text());
    });

    await gotoHydrated(page, "/switch-on");
    await expect(page.getByTestId("so-loading")).toBeVisible();
    await expect(page.getByTestId("so2-loading")).toBeVisible();

    await page.getByTestId("to-timeout").click();
    await expect(page.getByTestId("so-error")).toBeVisible();
    await expect(page.getByTestId("so-loading")).toHaveCount(0);
    // on={status.value} follows the same signal as on={status}.
    await expect(page.getByTestId("so2-other")).toBeVisible();
    await expect(page.getByTestId("so2-loading")).toHaveCount(0);

    await page.getByTestId("to-error").click();
    await expect(page.getByTestId("so-error")).toBeVisible();

    await page.getByTestId("to-other").click();
    await expect(page.getByTestId("so-default")).toBeVisible();
    await expect(page.getByTestId("so-error")).toHaveCount(0);

    await page.getByTestId("to-loading").click();
    await expect(page.getByTestId("so-loading")).toBeVisible();
    await expect(page.getByTestId("so-default")).toHaveCount(0);
    await expect(page.getByTestId("so2-loading")).toBeVisible();

    expect(problems).toEqual([]);
  });
});
