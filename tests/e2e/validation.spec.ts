// PRD-145: schemas on server functions and route handlers, in a browser, against a
// real server. Runs under fast dev (playwright.config.ts) and fast start
// (playwright.start.config.ts).

import { expect, test } from "@playwright/test";

const HASH = "PASSWORD_HASH_MARKER_MUST_NOT_SHIP";

test.describe("rpc() arguments checked against their schema", () => {
  test("bad arguments: the call rejects and the page shows each issue", async ({ page }) => {
    const answers: { status: number; type: string }[] = [];
    page.on("response", (response) => {
      if (response.url().includes("/__fast/rpc")) {
        answers.push({
          status: response.status(),
          type: response.headers()["content-type"] ?? "",
        });
      }
    });
    await page.goto("/validation");
    await expect(page.getByTestId("account-email")).toHaveText("ada@fast.dev");

    await page.getByTestId("rename-bad").click();
    await expect(page.getByTestId("rename-result")).toHaveText(
      "0: A riff needs a title.; 1: Too big: expected number to be <=240",
    );
    expect(answers.at(-1)).toEqual({ status: 422, type: "application/problem+json" });
  });

  test("good arguments: the function receives the schema's output", async ({ page }) => {
    await page.goto("/validation");
    await expect(page.getByTestId("account-email")).toHaveText("ada@fast.dev");
    await page.getByTestId("rename-good").click();
    // Trimmed by the schema before the function ran.
    await expect(page.getByTestId("rename-result")).toHaveText("Blue riff at 120 bpm");
  });
});

test.describe("a response schema keeps undeclared fields on the server", () => {
  test("the password hash never reaches the browser", async ({ page }) => {
    const bodies: Promise<string>[] = [];
    page.on("response", (response) => {
      bodies.push(response.text().catch(() => ""));
    });

    await page.goto("/validation");
    await expect(page.getByTestId("account-email")).toHaveText("ada@fast.dev");

    await page.getByTestId("account-rpc").click();
    await expect(page.getByTestId("account-fetched")).toHaveText("id,email");
    await page.getByTestId("account-route").click();
    await expect(page.getByTestId("account-fetched")).toHaveText("id,email");

    // The server-rendered page, its hydration data, every script and both calls.
    const seen = await Promise.all(bodies);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.filter((body) => body.includes(HASH))).toEqual([]);
    expect(await page.content()).not.toContain(HASH);
  });
});
