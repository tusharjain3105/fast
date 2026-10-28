// PRD-78 FR4: a hand-written form posting to a route handler, with JavaScript off,
// carries its CSRF token; the same form without it is refused, unless the route opts out.
// PRD-145: the handler takes the form through a body schema, so a bad one is a 422.
import { expect, test } from "@playwright/test";

import { e2ePort } from "./e2e-port";

test.use({ javaScriptEnabled: false });

// fast start (the start config, base port 3101) is production: __Host- and Secure. fast dev
// over plain http uses a name without the prefix and without Secure, which Safari keeps.
// e2ePort, not a literal: ports carry a per-checkout offset (PRD-138).
function production(baseURL: string | undefined): boolean {
  return (baseURL ?? "").endsWith(`:${e2ePort(3101)}`);
}

test.describe("CSRF tokens, JavaScript off", () => {
  test("a form with its token posts, under the mode's cookie", async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto("/csrf");
    const name = production(baseURL) ? "__Host-fast-csrf" : "fast-csrf";
    const cookie = (await context.cookies()).find((c) => c.name === name);
    expect(cookie).toBeDefined();
    expect(cookie?.secure).toBe(production(baseURL));
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe("/");
    await page.fill('input[name="name"]', " ada ");
    await page.click('button[type="submit"]');
    await expect(page.locator("#saved")).toHaveText("Saved ada");
  });

  test("a form that fails its body schema gets a 422 problem+json", async ({ page }) => {
    await page.goto("/csrf");
    await page.fill('input[name="name"]', "   ");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/csrf/submit")),
      page.click('button[type="submit"]'),
    ]);
    expect(response.status()).toBe(422);
    expect(response.headers()["content-type"]).toBe("application/problem+json");
    const problem = (await response.json()) as { issues: { path: string[]; message: string }[] };
    expect(problem.issues).toEqual([{ path: ["body", "name"], message: "A name is required." }]);
  });

  test("the same form without its token is refused with 403", async ({ page }) => {
    await page.goto("/csrf");
    await page.goto("/csrf/bare");
    await page.fill('input[name="name"]', "mallory");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/csrf/submit")),
      page.click('button[type="submit"]'),
    ]);
    expect(response.status()).toBe(403);
    await expect(page.locator("body")).toContainText("Forbidden");
  });

  test("a route with export const csrf = false takes the form without a token", async ({
    page,
  }) => {
    await page.goto("/csrf/to-hook");
    await page.fill('input[name="name"]', "paid");
    await page.click('button[type="submit"]');
    await expect(page.locator("#hooked")).toHaveText("Hooked paid");
  });
});
