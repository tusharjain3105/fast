// PRD-82 — Studio's power tools in a real browser against the fixture dev server:
// call as, dry run, typed forms, save as test, and Speed's Apply.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

// Playwright loads specs as CommonJS, where import.meta is not available.
const FIXTURE = join(__dirname, "fixture-app");

async function openFunction(page: Page, name: string): Promise<void> {
  await page.goto("/__studio#/playground");
  // The verb and the name are adjacent spans, so their text runs together.
  await page.locator(".ep-item", { hasText: new RegExp(`^\\s*(rpc|GET|POST|PAGE)\\s*${name}\\s*$`) }).click();
}

async function send(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Send/ }).click();
}

function response(page: Page) {
  return page.getByRole("region", { name: "Response" });
}

test.describe("Call as", () => {
  test("Anonymous is refused and a profile with the cookie is let in, from one screen", async ({
    page,
  }) => {
    await openFunction(page, "/traced/me");
    const callAs = page.getByRole("group", { name: "Call as" });

    await callAs.getByRole("button", { name: "Anonymous" }).click();
    await send(page);
    await expect(response(page)).toContainText("401");

    await callAs.getByRole("button", { name: "Add a profile" }).click();
    const dialog = page.getByRole("dialog", { name: "New profile" });
    await dialog.getByRole("textbox", { name: /name/ }).fill("ada");
    await dialog.getByRole("textbox", { name: /cookies/ }).fill("user=ada");
    await dialog.getByRole("button", { name: "Save profile" }).click();
    await expect(callAs.getByRole("button", { name: "ada" })).toHaveAttribute("aria-pressed", "true");

    await send(page);
    await expect(response(page)).toContainText("200");
    await expect(response(page)).toContainText('"user": "ada"');
    await expect(page.getByRole("region", { name: "History" })).toContainText("ada");

    // Profiles live in this browser, so they survive a reload.
    await page.reload();
    await expect(page.getByRole("group", { name: "Call as" }).getByRole("button", { name: "ada" })).toBeVisible();
  });
});

test.describe("Dry run", () => {
  test("a dry-run write shows in Side effects and leaves the table as it was", async ({ page }) => {
    await openFunction(page, "countVisits");
    await send(page);
    await expect(response(page)).toContainText("200");
    const before = Number((await response(page).locator(".response-pre").innerText()).trim());

    await openFunction(page, "addVisit");
    await expect(page.locator(".dry-run")).toContainText("Dry run");
    await expect(page.locator(".dry-run input")).toBeChecked();
    await page.getByRole("textbox", { name: /label/ }).fill("from studio");
    await send(page);
    await expect(response(page).locator(".response-pre")).toHaveText(String(before + 1));
    await page.getByRole("tab", { name: "Side effects" }).click();
    await expect(response(page)).toContainText("INSERT INTO studio_visits");
    await expect(response(page)).toContainText("rolled back");

    await openFunction(page, "countVisits");
    await send(page);
    await expect(response(page).locator(".response-pre")).toHaveText(String(before));
  });
});

test.describe("Typed forms", () => {
  test("a function's parameters become typed fields with edge cases and a raw JSON switch", async ({
    page,
  }) => {
    await openFunction(page, "typedEcho");
    await expect(page.locator(".call-target")).toContainText(
      "(title: string, done?: boolean, priority: number, tags?: string[])",
    );
    await page.getByRole("textbox", { name: /title/ }).fill("Buy milk");
    await page.getByRole("checkbox", { name: "done" }).check();
    await page.getByRole("group", { name: "Edge cases for priority" }).getByRole("button", { name: "1e9" }).click();
    await page.getByRole("textbox", { name: /tags/ }).fill('["a"]');
    await send(page);
    const body = response(page).locator(".response-pre");
    await expect(body).toContainText('"priority": 1000000000');
    await expect(body).toContainText('"done": true');

    await page.getByRole("button", { name: "raw JSON" }).click();
    await expect(page.getByRole("textbox", { name: /args/ })).toHaveValue('["Buy milk",true,1000000000,["a"]]');
    await page.getByRole("button", { name: "form", exact: true }).click();
    await page.getByRole("group", { name: "Edge cases for tags" }).getByRole("button", { name: "missing" }).click();
    await send(page);
    await expect(body).toContainText('"tags": []');
  });
});

test.describe("Save as test", () => {
  const file = join(FIXTURE, "tests", "trace.server.test.ts");
  test.afterEach(() => rmSync(join(FIXTURE, "tests"), { recursive: true, force: true }));

  test("a call becomes a bun test that passes", async ({ page }) => {
    rmSync(join(FIXTURE, "tests"), { recursive: true, force: true });
    await openFunction(page, "tracedLookup");
    await page.getByRole("textbox", { name: /email/ }).fill("ada@example.com");
    await send(page);
    await expect(response(page)).toContainText("200");
    await page.getByRole("tab", { name: "As a test" }).click();
    await expect(response(page).locator("pre")).toContainText("createRpcTester");
    await response(page).getByRole("button", { name: /^Save to tests\/trace\.server\.test\.ts/ }).click();
    await expect(response(page)).toContainText("Created tests/trace.server.test.ts");

    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain('it("tracedLookup as This tab (dry run): answers 200"');
    // The saved test runs, and passes, in the app.
    execFileSync("bun", ["test", "tests/trace.server.test.ts"], { cwd: FIXTURE, stdio: "pipe" });
  });
});

test.describe("Apply", () => {
  const pageFile = join(FIXTURE, "routes", "apply-me", "index.tsx");
  let original = "";
  test.beforeEach(() => {
    original = readFileSync(pageFile, "utf8");
  });
  test.afterEach(() => writeFileSync(pageFile, original));

  test("previews the line, writes it on confirm, and re-measures the page", async ({ page }) => {
    await page.goto("/__studio#/speed");
    const row = page.locator(".table-row", { hasText: "/apply-me" });
    await expect(row).toContainText("could be static", { timeout: 10_000 });
    await row.click();
    const detail = page.getByRole("complementary", { name: "Page detail" });
    await detail.getByRole("button", { name: "Apply and re-measure" }).click();
    await expect(detail.getByLabel("The change")).toContainText('+ export const renderMode = "static";');
    expect(readFileSync(pageFile, "utf8")).toBe(original);

    await detail.getByRole("button", { name: "Write it" }).click();
    await expect(detail).toContainText("Now static", { timeout: 15_000 });
    await expect(detail).not.toContainText("measuring", { timeout: 20_000 });
    expect(readFileSync(pageFile, "utf8")).toContain('export const renderMode = "static";');
    await expect(page.locator(".table-row", { hasText: "/apply-me" })).toContainText("static");
  });
});
