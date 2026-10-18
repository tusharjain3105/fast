// PRD-120: a reactive class renders on the server, hydrates and updates, on HTML
// and SVG, and class with className is one joined class list.
import { expect, test } from "@playwright/test";

test("the server renders class, and class with className as one attribute", async ({
  request,
}) => {
  const html = await (await request.get("/class-attr")).text();
  const tag = (testId: string): string =>
    html.match(new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
  expect(tag("reactive-class")).toContain('class="off"');
  expect(tag("both")).toContain('class="off base"');
  expect(tag("both").match(/class=/g)).toHaveLength(1);
});

test("a reactive class hydrates and updates on HTML and SVG", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/class-attr");

  await expect(page.getByTestId("reactive-class")).toHaveAttribute("class", "off");
  await expect(page.getByTestId("both")).toHaveAttribute("class", "off base");

  await page.getByTestId("toggle").click();
  await expect(page.getByTestId("reactive-class")).toHaveAttribute("class", "on");
  await expect(page.getByTestId("both")).toHaveAttribute("class", "on base");
  await expect(page.getByTestId("svg")).toHaveAttribute("class", "on");
  await expect(page.getByTestId("svg-class-name")).toHaveAttribute("class", "on");

  await page.getByTestId("toggle").click();
  await expect(page.getByTestId("reactive-class")).toHaveAttribute("class", "off");
  await expect(page.getByTestId("both")).toHaveAttribute("class", "off base");
  expect(errors).toEqual([]);
});
