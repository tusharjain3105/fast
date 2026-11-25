// PRD-81 — Fast Studio 2 in a real browser against the fixture dev server:
// the shell, Requests, Speed, Playground, Signals and Database.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // Google Fonts may be unreachable offline; that is not a Studio error.
    if (m.type() === "error" && !m.text().includes("fonts.g")) errors.push(m.text());
  });
  return errors;
}

test.describe("Studio 2 shell", () => {
  test("boots with the five views and none of Studio 1's panels", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/__studio");
    const nav = page.getByRole("navigation", { name: "Studio views" });
    for (const name of ["Requests", "Speed", "Playground", "Signals", "Database"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(nav.getByRole("link", { name: "Requests" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Routes", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Logs", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("status")).toContainText("live", { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test("the view is in the URL, so reload and back keep it", async ({ page }) => {
    await page.goto("/__studio");
    await page.getByRole("link", { name: "Speed", exact: true }).click();
    await expect(page).toHaveURL(/#\/speed$/);
    await page.reload();
    await expect(page.getByRole("heading", { name: "How fast each page is, and why" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("link", { name: "Requests" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("is light by default, and the theme toggle is remembered", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/__studio");
    const bg = (): Promise<string> => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(await bg()).toBe("rgb(244, 244, 240)");
    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    expect(await bg()).toBe("rgb(14, 15, 18)");
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    expect(await bg()).toBe("rgb(14, 15, 18)");
    await page.getByRole("button", { name: "Switch to light theme" }).click();
  });

  test("follows a dark OS until a theme is picked", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/__studio");
    await page.evaluate(() => localStorage.removeItem("fast-studio-theme"));
    await page.reload();
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(14, 15, 18)");
  });

  for (const view of ["requests", "speed", "playground", "signals", "database"]) {
    test(`${view} has no horizontal scroll at phone width`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/__studio#/${view}`);
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe("Requests", () => {
  test("an app request appears live, and opens to its waterfall and route", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/__studio#/requests");
    await expect(page.getByRole("status")).toContainText("live", { timeout: 10_000 });
    const res = await page.request.get("/binding");
    const id = res.headers()["x-fast-trace"];
    expect(id).toBeTruthy();

    const item = page.locator(".req-item", { hasText: "GET /binding" }).first();
    await expect(item).toBeVisible({ timeout: 10_000 });
    await item.click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("/binding");
    await expect(page.locator(".wf-row", { hasText: "SSR render" })).toBeVisible();
    await expect(page.locator(".wf-boundary")).toContainText("HTML");
    const context = page.getByRole("complementary", { name: "Request context" });
    await expect(context).toContainText("routes/binding/index.tsx");
    await expect(context).toContainText("ssr (default)");
    expect(errors).toEqual([]);
  });

  test("shows what a request sent and what came back, in full (PRD-83)", async ({ page }) => {
    const res = await page.request.post("/api/echo", {
      data: { msg: "hello from the test" },
      headers: { cookie: "user=ada; theme=dark", "x-debug": "on" },
    });
    const id = res.headers()["x-fast-trace"];
    await page.goto("/__studio#/requests");
    await page.locator(".req-item", { hasText: "POST /api/echo" }).first().click();

    const request = page.getByRole("region", { name: "Request" });
    const response = page.getByRole("region", { name: "Response" });
    await expect(request).toContainText('"msg": "hello from the test"');
    await expect(response).toContainText('"echo": "hello from the test"');

    await request.getByRole("tab", { name: /^Headers/ }).click();
    await expect(request).toContainText("x-debug");
    await expect(request).toContainText("on");
    await request.getByRole("tab", { name: /^Cookies/ }).click();
    await expect(request.locator(".exchange-kv")).toContainText("userada");
    await expect(request.locator(".exchange-kv")).toContainText("themedark");

    // The trace itself still holds no values; only the details do.
    const trace = await (await page.request.get(`/__studio/api/traces/${id}`)).text();
    expect(trace).not.toContain("hello from the test");
    expect(trace).not.toContain("dark");
  });

  test("shows a server function's arguments and returned value decoded (PRD-83)", async ({
    page,
  }) => {
    await page.goto("/rpc");
    await page.getByTestId("rpc-call").click();
    await expect(page.getByTestId("rpc-result")).toHaveText("hello ada, from the server");

    await page.goto("/__studio#/requests");
    await page.locator(".req-item", { hasText: "rpc greet" }).first().click();
    const request = page.getByRole("region", { name: "Request" });
    const response = page.getByRole("region", { name: "Response" });
    await expect(request.getByRole("tab", { name: "Arguments" })).toHaveAttribute("aria-selected", "true");
    await expect(request).toContainText('"ada"');
    await expect(response.getByRole("tab", { name: "Returned" })).toHaveAttribute("aria-selected", "true");
    await expect(response).toContainText('"hello ada, from the server"');
  });

  test("filters by kind", async ({ page }) => {
    await page.request.get("/api/echo?x=1");
    await page.goto("/__studio#/requests");
    await page.getByRole("group", { name: "Filter requests" }).getByRole("button", { name: "API" }).click();
    await expect(page.locator(".req-item").first()).toContainText("/api/echo");
    // route handler calls only: no pages, no server functions.
    for (const label of await page.locator(".req-item").allInnerTexts()) {
      expect(label).not.toContain("rpc ");
      expect(label).not.toMatch(/GET \/(binding|rpc|control-flow|user)\b/);
    }
  });
});

test.describe("Speed", () => {
  test("shows each page's resolved render mode and why, with no line to paste", async ({ page }) => {
    await page.goto("/__studio#/speed");
    // PRD-160: an undeclared page is resolved by Fast, so it shows its mode, not a suggestion.
    const row = page.locator(".table-row", { hasText: "/binding/start" });
    await expect(row).toContainText("static (auto)", { timeout: 20_000 });
    await expect(row).not.toContainText("could be");
    await row.click();
    const detail = page.getByRole("complementary", { name: "Page detail" });
    await expect(detail).toContainText("nothing on this page reads the request or loads data");
    await expect(detail.locator("pre")).toHaveCount(0);
    // /rpc calls the server: ssr (auto), with the call and its file:line.
    const rpc = page.locator(".table-row", { hasText: "/rpc" }).first();
    await expect(rpc).toContainText("ssr (auto)");
    await rpc.click();
    await expect(detail).toContainText("Auto: loads data");
    await expect(detail).toContainText(/routes\/rpc\/[^ ]*:\d+|server\/[^ ]*:\d+|lib\/[^ ]*:\d+/);
  });

  test("Measure requests pages and fills in their timings", async ({ page }) => {
    await page.goto("/__studio#/speed");
    const measure = page.getByRole("button", { name: "Measure", exact: true });
    await measure.click();
    await expect(measure).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator(".table-row", { hasText: "/binding/start" })).not.toContainText("not measured");
  });
});

test.describe("Playground", () => {
  test("calls a server function through the real endpoint and opens its trace", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/__studio#/playground");
    await page.locator(".ep-item", { hasText: "tracedLookup" }).click();
    // Its parameter is typed in its source, so the form has an email field (PRD-82).
    await page.getByRole("textbox", { name: /email/ }).fill("ada@example.com");
    await page.getByRole("button", { name: /^Send/ }).click();

    const response = page.getByRole("region", { name: "Response" });
    await expect(response).toContainText("200");
    await expect(response.locator(".response-pre")).toContainText('"email": "ada@example.com"');

    await page.getByRole("tab", { name: "Trace" }).click();
    await expect(response).toContainText("SELECT ? AS email");
    await page.getByRole("button", { name: "Open in Requests" }).click();
    await expect(page).toHaveURL(/#\/requests$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("tracedLookup");
    expect(errors).toEqual([]);
  });

  test("a call runs the app's own middleware, which shows in its headers and trace", async ({
    page,
  }) => {
    await page.goto("/__studio#/playground");
    await page.locator(".ep-item", { hasText: /^\s*GET\s*\/traced\s*$/ }).click();
    await page.getByRole("button", { name: /^Send/ }).click();
    const response = page.getByRole("region", { name: "Response" });
    await expect(response).toContainText('"through": "middleware"');
    await page.getByRole("tab", { name: "Headers" }).click();
    await expect(response).toContainText("x-fixture-middleware: 1");
    await page.getByRole("tab", { name: "Trace" }).click();
    await expect(response).toContainText("routes/traced/_middleware.ts");
  });

  test("sends a page as a nav partial, and lists the call in history", async ({ page }) => {
    await page.goto("/__studio#/playground");
    await page.locator(".ep-item", { hasText: "/server-nav" }).click();
    await page.getByRole("button", { name: "Nav partial" }).click();
    await page.getByRole("button", { name: /^Send/ }).click();
    await expect(page.getByRole("region", { name: "Response" })).toContainText("200");
    await expect(page.getByRole("region", { name: "History" })).toContainText("GET /server-nav");
  });

  test("a server function error shows the endpoint's message", async ({ page }) => {
    await page.goto("/__studio#/playground");
    await page.locator(".ep-item", { hasText: "boom" }).click();
    await page.getByRole("button", { name: /^Send/ }).click();
    const response = page.getByRole("region", { name: "Response" });
    await expect(response).toContainText("500");
    await expect(response).toContainText("the riff table is on fire");
  });
});

test.describe("Signals and Database", () => {
  test("reactivity bridge streams the app's signal graph to the server", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1000);
    const res = await page.request.get("/__studio/api/reactivity");
    const graph = await res.json();
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);
    expect(graph.nodes.some((n: { name?: string }) => typeof n.name === "string")).toBe(true);
  });

  test("Signals draws the graph of a connected app tab", async ({ context }) => {
    const app = await context.newPage();
    await app.goto("/");
    await app.waitForTimeout(800);
    const studio = await context.newPage();
    await studio.goto("/__studio#/signals");
    await expect(studio.locator(".graph-wrap canvas")).toBeVisible({ timeout: 15_000 });
    await expect(studio.locator(".legend-chips")).not.toContainText(/^0 nodes/);
  });

  test("Database shows the schema and runs a query, refusing a write by default", async ({ page }) => {
    await page.goto("/__studio#/database");
    await expect(page.getByText("users", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("posts", { exact: true })).toBeVisible();
    await expect(page.getByText("001_init.sql")).toBeVisible();
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.locator(".toast", { hasText: "rows" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("textbox", { name: "SQL" }).fill("DELETE FROM users");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.locator(".callout.err")).toBeVisible();
  });

  test("Database shows PRD-162's column kinds, defaults and references", async ({ page }) => {
    await page.goto("/__studio#/database");
    const notes = page.locator(".card", { has: page.getByText("notes", { exact: true }) });
    await expect(notes).toBeVisible({ timeout: 15_000 });
    const row = (name: string) =>
      notes.locator(".db-col", { has: page.getByText(name, { exact: true }) });
    await expect(row("id")).toContainText("uuid");
    await expect(row("id")).toContainText("default uuid");
    await expect(row("authorId")).toContainText("references users.id (cascade)");
    await expect(row("status")).toContainText("enum: draft, published");
    await expect(row("status")).toContainText('default "draft"');
    await expect(row("pinned")).toContainText("boolean");
    await expect(row("pinned")).toContainText("default false");
    await expect(row("meta")).toContainText("json");
    await expect(row("updatedAt")).toContainText("timestamp");
    await expect(row("updatedAt")).toContainText("on update now");
  });
});
