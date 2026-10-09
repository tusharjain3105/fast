// PRD-59: bind:value / bind:checked and reactive reads, in a real browser against the dev
// server. Every control matrix row runs twice: on a server rendered page, and on
// the same page reached by client navigation.
import { expect, type Page, test } from "@playwright/test";

async function serverRendered(page: Page): Promise<void> {
  await page.goto("/binding");
  // Hydration is done once a bound event writes back.
  await page.getByTestId("text").fill("hydrated");
  await expect(page.getByTestId("text-out")).toHaveText("hydrated");
}

async function clientNavigated(page: Page): Promise<void> {
  await page.goto("/binding/start");
  await page.getByTestId("to-binding").click();
  await expect(page).toHaveURL(/\/binding$/);
  await expect(page.getByTestId("binding-page")).toBeVisible();
}

for (const [label, open] of [
  ["server rendered", serverRendered],
  ["after client navigation", clientNavigated],
] as const) {
  test.describe(`two way binding (${label})`, () => {
    test("bind:value text round trips; plain value= never writes back", async ({ page }) => {
      await open(page);
      await page.getByTestId("text").fill("typed");
      await expect(page.getByTestId("text-out")).toHaveText("typed");

      await page.getByTestId("one-way").fill("ignored");
      await expect(page.getByTestId("one-way-out")).toHaveText("fixed");

      await expect(page.getByTestId("plain")).toHaveValue("plain");
      await page.getByTestId("plain").fill("ignored");
      await expect(page.getByTestId("plain-out")).toHaveText("plain");
    });

    test("a store member round trips through bind:value and bind:checked", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("store-handle")).toHaveValue("ada");
      await page.getByTestId("store-handle").fill("grace");
      await expect(page.getByTestId("store-handle-out")).toHaveText("grace");

      await expect(page.getByTestId("store-done")).not.toBeChecked();
      await page.getByTestId("store-done").check();
      await expect(page.getByTestId("store-done-out")).toHaveText("true");
    });

    test("bind:checked on a <For> item writes the store member", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("todo-b")).toBeChecked();
      await page.getByTestId("todo-a").check();
      await expect(page.getByTestId("todos-done")).toHaveText("a,b");
      await page.getByTestId("todo-b").uncheck();
      await expect(page.getByTestId("todos-done")).toHaveText("a");
    });

    test("checkbox round trips as a boolean", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("agreed")).not.toBeChecked();
      await page.getByTestId("agreed").check();
      await expect(page.getByTestId("agreed-out")).toHaveText("true");
      await page.getByTestId("agreed").uncheck();
      await expect(page.getByTestId("agreed-out")).toHaveText("false");
    });

    test("number coerces to a number, and a cleared field writes null", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("age")).toHaveValue("30");
      await page.getByTestId("age").fill("42");
      await expect(page.getByTestId("age-out")).toHaveText("42");
      await page.getByTestId("age").fill("");
      await expect(page.getByTestId("age-out")).toHaveText("null");
    });

    test("select multiple round trips an array", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("colours")).toHaveValues(["green"]);
      await page.getByTestId("colours").selectOption(["red", "blue"]);
      await expect(page.getByTestId("colours-out")).toHaveText("red,blue");
    });

    test("a radio group writes the selected option", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("size-m")).toBeChecked();
      await page.getByTestId("size-l").check();
      await expect(page.getByTestId("size-out")).toHaveText("l");
      await expect(page.getByTestId("size-m")).not.toBeChecked();
    });

    test("a radio value matching no option leaves every radio unselected", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("orphan-a")).not.toBeChecked();
      await expect(page.getByTestId("orphan-b")).not.toBeChecked();
    });

    test("bind:value={f.name} and {...bind(f.name)} both drive validateOn blur", async ({
      page,
    }) => {
      await open(page);
      for (const id of ["via-value", "via-bind"]) {
        // Blur alone, no typing: only touched-on-blur can make the error appear.
        await expect(page.getByTestId(`${id}-error`)).toHaveText("");
        await page.getByTestId(id).focus();
        await page.getByTestId("blur-sink").focus();
        await expect(page.getByTestId(`${id}-touched`)).toHaveText("true");
        await expect(page.getByTestId(`${id}-error`)).toHaveText("too short");
      }
    });

    test("{q.loading} and {q.status} update", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("status")).toHaveText("success");
      await expect(page.getByTestId("loading")).toHaveText("");
      await page.getByTestId("refetch").click();
      await expect(page.getByTestId("loading")).toHaveText("true");
      await expect(page.getByTestId("status")).toHaveText("loading");
      await expect(page.getByTestId("status")).toHaveText("success");
      await expect(page.getByTestId("loading")).toHaveText("");
    });
  });
}

test("select multiple bound to a non-array signal is an error naming bind:value", async ({
  page,
}) => {
  const response = await page.goto("/binding/bad-select");
  expect(response?.status()).toBe(500);
  await expect(page.locator("body")).toContainText("bind:value");
  await expect(page.locator("body")).toContainText("array signal");
});
