// PRD-85 task 3: the mini studio in a dev page of the fixture app. It lives in a shadow root;
// Playwright's locators pierce open shadow roots, so they reach inside it as a user would.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Locator, type Page, test } from "@playwright/test";

const FIXTURE = join(__dirname, "fixture-app");
const HOST = "#__fast-mini-studio";

function mini(page: Page): Locator {
  return page.locator(HOST);
}

function pill(page: Page): Locator {
  return mini(page).locator('[data-part="pill"]');
}

async function violations(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.exposeFunction("__miniViolation", (text: string) => seen.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { __miniViolation: (text: string) => void }).__miniViolation(
        `${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`,
      );
    });
  });
  return seen;
}

async function ready(page: Page, path = "/mini"): Promise<void> {
  await page.goto(path);
  await expect(pill(page)).toBeVisible();
  // Hydrated, and the bridge has said which page this is.
  await expect(pill(page)).toContainText(/ssr|static|isr|ppr/);
}

test.beforeEach(async ({ page }) => {
  // ⌥F is remembered per browser: every test starts with it shown.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("mini-spec-kept") === null)
      localStorage.removeItem("fast-mini:hidden");
  });
});

test.describe("mini studio", () => {
  test("the pill: route, render mode and server time, in its own host, with no violation", async ({
    page,
  }) => {
    const seen = await violations(page);
    await ready(page);
    await expect(pill(page)).toContainText("/mini");
    await expect(pill(page)).toContainText(/ms/);
    expect((await pill(page).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // One host, nothing of its own in the app's DOM, and the old launcher gone.
    expect(await page.locator("#__fast-studio-launcher").count()).toBe(0);
    expect(await mini(page).evaluate((host) => host.children.length)).toBe(0);
    expect(await mini(page).evaluate((host) => host.parentElement?.tagName)).toBe("BODY");
    await page.waitForTimeout(200);
    expect(seen).toEqual([]);
  });

  test("its styles stay in, the app's stay out", async ({ page }) => {
    await ready(page);
    // Under the page's policy: a style block with the page's own nonce.
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.nonce = document.querySelector<HTMLElement>("script[nonce]")?.nonce ?? "";
      style.textContent =
        "* { background: rgb(255, 0, 0) !important; font-size: 40px !important; }";
      document.head.append(style);
    });
    await expect
      .poll(() => page.getByTestId("mini-inc").evaluate((el) => getComputedStyle(el).fontSize))
      .toBe("40px");
    const pillBackground = await pill(page).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(pillBackground).not.toBe("rgb(255, 0, 0)");
    expect(await pill(page).evaluate((el) => getComputedStyle(el).fontSize)).toBe("13px");
    // Its own .pill class means nothing to the app.
    const appButton = page.getByTestId("mini-inc");
    expect(await appButton.evaluate((el) => getComputedStyle(el).borderRadius)).not.toBe("999px");
  });

  test("a click: the after-interaction state, then Last action with its rpc, sql, signal and dom", async ({
    page,
  }) => {
    await ready(page);
    await page.getByTestId("mini-visit").click();
    await expect(page.getByTestId("mini-visits")).not.toHaveText("0");
    await expect(pill(page)).toContainText("addVisit");
    await expect(pill(page)).toContainText(/\d+ patch(es)? · [\d.]+ ms/);
    await expect(mini(page).locator('[data-part="bar"]').first()).toBeVisible();

    await pill(page).click();
    await expect(mini(page).getByRole("tab", { name: "Last action" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const chain = mini(page).locator('[data-part="chain"]');
    await expect(chain).toContainText("click button");
    await expect(chain).toContainText("addVisit");
    await expect(chain).toContainText("INSERT INTO studio_visits");
    await expect(chain).toContainText("visits");
    await expect(chain).toContainText(/\d+ patch/);
    const timeline = mini(page).getByRole("link", { name: "Full timeline" });
    await expect(timeline).toHaveAttribute("href", /^\/__studio#\/requests\/.+/);
  });

  test("X-ray: hover labels a node with its component and file:line, a click pins it", async ({
    page,
  }) => {
    await ready(page);
    await page.keyboard.press("Alt+KeyX");
    await page.getByTestId("mini-count").hover();
    const label = mini(page).locator('[data-part="xray-label"]');
    await expect(label).toContainText("Counter · routes/mini/index.tsx:12");
    await page.getByTestId("mini-inc").click();
    // Pinned, not clicked: X-ray keeps the click from the app.
    await expect(page.getByTestId("mini-count")).toHaveText("0");
    const inspect = mini(page).locator('[data-part="inspect"]');
    await expect(inspect).toContainText("routes/mini/index.tsx:13");
    await expect(inspect).toContainText("routes/mini/index.tsx#Counter");
    await expect(inspect.locator("table")).toContainText("count");
    await expect(mini(page).getByRole("button", { name: /x-ray/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.keyboard.press("Alt+KeyX");
    await page.getByTestId("mini-inc").click();
    await expect(page.getByTestId("mini-count")).toHaveText("1");
  });

  test("a server error opens its card in place of the error overlay", async ({ page }) => {
    await ready(page);
    await page.getByTestId("mini-boom").click();
    const card = mini(page).getByRole("alert");
    await expect(card).toContainText("500");
    await expect(card).toContainText("the riff table is on fire");
    await expect(card).toContainText("server/riffs.server.ts:18");
    await expect(card.getByRole("link", { name: "See request" })).toHaveAttribute(
      "href",
      /^\/__studio#\/requests\/.+/,
    );
    await expect(
      card.getByRole("button", { name: /open in editor|copy file:line/i }),
    ).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.locator("#fast-error-overlay").count()).toBe(0);
    // See request opens Studio on that very trace.
    const [studio] = await Promise.all([
      page.context().waitForEvent("page"),
      card.getByRole("link", { name: "See request" }).click(),
    ]);
    await expect(studio.getByRole("heading", { level: 1 })).toContainText("boom", {
      timeout: 15_000,
    });
    await studio.close();
  });

  test("a hydration mismatch: server and browser side by side, with its file:line", async ({
    page,
  }) => {
    await page.goto("/server-auth-show/login");
    const card = mini(page).locator('[data-part="mismatch"]');
    await expect(card).toContainText("Server");
    await expect(card).toContainText("false");
    await expect(card).toContainText("true");
    await expect(card).toContainText("routes/server-auth-show/_layout.tsx:10");
  });

  test("HMR: an edit shows the file swapped and the signals kept", async ({ page }) => {
    const file = join(FIXTURE, "routes", "mini", "index.tsx");
    const original = readFileSync(file, "utf8");
    try {
      await ready(page);
      await page.getByTestId("mini-inc").click();
      writeFileSync(file, original.replace(">Mini studio</h1>", ">Mini studio edited</h1>"));
      await expect(page.getByTestId("mini-title")).toHaveText("Mini studio edited", {
        timeout: 15_000,
      });
      await expect(pill(page)).toContainText("index.tsx swapped");
      await expect(pill(page)).toContainText(/\d+ signals? kept/);
    } finally {
      writeFileSync(file, original);
    }
    await expect(page.getByTestId("mini-title")).toHaveText("Mini studio", { timeout: 15_000 });
  });

  test("⌥F hides it in this browser, remembered across a reload, and brings it back", async ({
    page,
  }) => {
    await ready(page);
    await page.keyboard.press("Alt+KeyF");
    await expect(pill(page)).toHaveCount(0);
    await page.evaluate(() => sessionStorage.setItem("mini-spec-kept", "1"));
    await page.reload();
    await expect(page.getByTestId("mini-title")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(pill(page)).toHaveCount(0);
    await page.keyboard.press("Alt+KeyF");
    await expect(pill(page)).toBeVisible();
  });

  test("390 px: the pill and the open panel fit, every control reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page);
    const box = await pill(page).boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await pill(page).click();
    const panel = mini(page).locator('[data-part="panel"]');
    const panelBox = await panel.boundingBox();
    expect(panelBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((panelBox?.x ?? 0) + (panelBox?.width ?? 0)).toBeLessThanOrEqual(390);
    for (const name of ["Last action", "Inspect", "Speed"]) {
      await expect(mini(page).getByRole("tab", { name })).toBeInViewport();
    }
    await mini(page).getByRole("tab", { name: "Speed" }).click();
    await expect(mini(page).locator('[data-part="speed"]')).toContainText("hydrate");
    await expect(mini(page).getByRole("link", { name: "See in Speed" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  });

  test("follows the page: light unless the page is dark", async ({ page }) => {
    const background = (): Promise<string> =>
      pill(page).evaluate((el) => getComputedStyle(el).backgroundColor);
    // A light page in a dark OS stays light.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.colorScheme = "light";
      });
    });
    await ready(page);
    await expect.poll(background).toBe("rgb(255, 255, 255)");
    // The page turns dark: so does the mini studio.
    await page.evaluate(() => {
      document.documentElement.style.colorScheme = "dark";
      document.body.style.backgroundColor = "rgb(14, 15, 18)";
    });
    await expect.poll(background).toBe("rgb(22, 23, 27)");
  });

  test("the fixture's own theme: dark with the OS, as its page is", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await ready(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
      "dark",
    );
    await expect
      .poll(() => pill(page).evaluate((el) => getComputedStyle(el).backgroundColor))
      .toBe("rgb(22, 23, 27)");
  });

  test("hidden with ⌥F, a failed server call's rejection is the error overlay's again", async ({
    page,
  }) => {
    await ready(page);
    await page.keyboard.press("Alt+KeyF");
    await expect(pill(page)).toHaveCount(0);
    await page.getByTestId("mini-boom").click();
    await expect(page.locator("#fast-error-overlay")).toContainText("the riff table is on fire");
    await expect(mini(page).getByRole("alert")).toHaveCount(0);
  });

  test("the panel header: open full Studio goes to /__studio, collapse returns to the pill", async ({
    page,
  }) => {
    await ready(page);
    await pill(page).click();
    const full = mini(page).getByRole("link", { name: "Open full Studio" });
    await expect(full).toHaveAttribute("href", "/__studio");
    await expect(full).toHaveAttribute("target", "_blank");
    await mini(page)
      .getByRole("button", { name: /collapse/i })
      .click();
    await expect(mini(page).locator('[data-part="panel"]')).toHaveCount(0);
    await expect(pill(page)).toBeFocused();
  });

  test("never inside a frame", async ({ page }) => {
    // The dev policy forbids framing (frame-ancestors 'none'): lifted for the framed copy only,
    // so the page really loads in the frame and the guard is what keeps the overlay out.
    await page.route("**/mini?framed=1", async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-security-policy"];
      delete headers["x-frame-options"];
      await route.fulfill({ response, headers });
    });
    await ready(page);
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.src = "/mini?framed=1";
      frame.name = "framed";
      document.body.append(frame);
    });
    const framed = page.frameLocator('iframe[name="framed"]');
    await expect(framed.getByTestId("mini-title")).toBeVisible();
    // Hydrated (a click counts), so the overlay would have mounted by now.
    await expect(async () => {
      await framed.getByTestId("mini-inc").click();
      await expect(framed.getByTestId("mini-count")).not.toHaveText("0", { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await expect(framed.locator(HOST)).toHaveCount(0);
    await expect(mini(page)).toHaveCount(1);
  });
});

// PRD-160: an undeclared page shows the mode the dev server resolved, and why.
test.describe("mini studio: resolved render modes", () => {
  async function settledPill(page: Page, path: string, label: string): Promise<void> {
    // Served ssr, "resolving", until the dev server's first resolution of the page lands.
    await expect
      .poll(
        async () => {
          await page.goto(path);
          await expect(pill(page)).toBeVisible();
          return (await pill(page).textContent()) ?? "";
        },
        { timeout: 20_000 },
      )
      .toContain(label);
  }

  test("a pure page: static (auto)", async ({ page }) => {
    await settledPill(page, "/auto-static", "static (auto)");
    await pill(page).click();
    await mini(page).getByRole("tab", { name: "Speed" }).click();
    const speed = mini(page).locator('[data-part="speed"]');
    await expect(speed).toContainText("static (auto)");
    await expect(speed).toContainText("nothing on this page reads the request");
  });

  test("a page reading a cookie: ssr (auto), with the read and its file:line", async ({ page }) => {
    await settledPill(page, "/auto-static/cookie", "ssr (auto)");
    await pill(page).click();
    await mini(page).getByRole("tab", { name: "Speed" }).click();
    const speed = mini(page).locator('[data-part="speed"]');
    await expect(speed).toContainText('reads cookie "flavour"');
    await expect(speed).toContainText("routes/auto-static/cookie.tsx:5");
  });
});
