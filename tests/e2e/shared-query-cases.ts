// PRD-139: two components on one key make one request. Shared by the dev suite
// (shared-query.spec.ts) and the built-app suite (tests/e2e-prod).
import { expect, type Page, test } from "@playwright/test";

function countRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/shared-query/me") count++;
  });
  return () => count;
}

async function bothShow(page: Page, text: RegExp | string): Promise<void> {
  await expect(page.getByTestId("header-me")).toHaveText(text);
  await expect(page.getByTestId("sidebar-me")).toHaveText(text);
}

export function sharedQueryCases(): void {
  test.describe("shared queries by key", () => {
    test("first load: one request, both components show it", async ({ page }) => {
      const requests = countRequests(page);
      await page.goto("/shared-query");
      await bothShow(page, /^ann #\d+$/);
      expect(await page.getByTestId("header-me").textContent()).toBe(
        await page.getByTestId("sidebar-me").textContent(),
      );
      await page.waitForTimeout(300);
      expect(requests()).toBe(1);
    });

    test("client navigation to the page: one request", async ({ page }) => {
      await page.goto("/shared-query/away");
      await page.evaluate(() => {
        (window as unknown as { __sameDocument: boolean }).__sameDocument = true;
      });
      const requests = countRequests(page);
      await page.getByTestId("link-shared-query").click();
      await expect(page).toHaveURL(/\/shared-query$/);
      await bothShow(page, /^ann #\d+$/);
      const same = await page.evaluate(
        () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true,
      );
      expect(same).toBe(true);
      await page.waitForTimeout(300);
      expect(requests()).toBe(1);
    });

    test("a refetch in one component updates both", async ({ page }) => {
      const requests = countRequests(page);
      await page.goto("/shared-query");
      await bothShow(page, /^ann #\d+$/);
      const before = Number((await page.getByTestId("header-me").textContent())?.split("#")[1]);
      await page.getByTestId("refetch-me").click();
      await bothShow(page, `ann #${before + 1}`);
      expect(requests()).toBe(2);
    });
  });
}
