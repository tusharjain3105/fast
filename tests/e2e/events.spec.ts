// PRD-36.2 — event listener survival across hydration.
import { expect, test } from "@playwright/test";

test.describe("event survival", () => {
  test("counter button responds immediately after hydration", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("1");
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("2");
  });

  test("text input updates bound state via onInput", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("echo-input").fill("hello fast");
    await expect(page.getByTestId("echo")).toHaveText("hello fast");
  });

  test("time-to-interactive: DOMContentLoaded → hydration complete is fast", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as Window & { __dcl?: number; __hydrated?: number };
      document.addEventListener("DOMContentLoaded", () => {
        w.__dcl = performance.now();
      });
      const origLog = console.log.bind(console);
      console.log = (...args: unknown[]) => {
        if (typeof args[0] === "string" && args[0].includes("Hydrated")) {
          w.__hydrated = performance.now();
        }
        origLog(...args);
      };
    });

    await page.goto("/");
    await page.waitForFunction(
      () => (window as Window & { __hydrated?: number }).__hydrated != null,
    );
    const tti = await page.evaluate(() => {
      const w = window as Window & { __dcl?: number; __hydrated?: number };
      return (w.__hydrated ?? 0) - (w.__dcl ?? 0);
    });
    // Dev server compiles/serves modules unbundled on first load, so this is a
    // generous ceiling; the production TTI target for the fixture is < 100ms.
    // (tti can be a hair below 0 — sub-ms event-ordering noise between the
    // DOMContentLoaded listener and the module script's "Hydrated!" log.)
    expect(Number.isFinite(tti)).toBe(true);
    expect(tti).toBeLessThan(2000);
  });
});
