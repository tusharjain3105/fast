// A component given no children gets `children` undefined whether the server,
// `fast dev` (jsxDEV) or a production client bundle (jsx) rendered it. Shared by
// the dev suite (childless.spec.ts) and the built-app suite (tests/e2e-prod).
import { expect, test } from "@playwright/test";

export function childlessCases(): void {
  test("a childless component sees children undefined, server and client", async ({ page }) => {
    await page.goto("/childless");
    await expect(page.getByTestId("childless-server")).toHaveText("undefined");
    await page.getByTestId("childless-open").click();
    await expect(page.getByTestId("childless-client")).toHaveText("undefined");
  });
}
