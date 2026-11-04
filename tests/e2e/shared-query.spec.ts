// PRD-139: queries with one key share one request and one result, under `fast dev`.
import { expect, test } from "@playwright/test";

import { sharedQueryCases } from "./shared-query-cases";

sharedQueryCases();

test("one key with two different getters warns in the console, naming both call sites", async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "warning" && msg.text().includes("shared-mismatch"))
      warnings.push(msg.text());
  });
  await page.goto("/shared-query/mismatch");
  // Only the first getter runs, for both.
  await expect(page.getByTestId("mismatch-first")).toHaveText("first");
  await expect(page.getByTestId("mismatch-second")).toHaveText("first");
  expect(warnings.length).toBeGreaterThanOrEqual(1);
  const sites = warnings[0]?.match(/mismatch\.tsx[^\s]*:\d+:\d+/g) ?? [];
  expect(sites.length).toBe(2);
  expect(sites[0]).not.toBe(sites[1]);
});
