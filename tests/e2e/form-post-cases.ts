// PRD-49: a form() through <Form of>, with JavaScript off and on. Shared by the dev suite
// (form-posts.spec.ts, also run under fast start) and the built-app suite (tests/e2e-prod,
// also run against the compiled binary).
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

async function signupCount(request: APIRequestContext): Promise<number> {
  return ((await (await request.get("/forms/count")).json()) as { count: number }).count;
}

function uniqueHandle(): string {
  return `ada${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
}

/** Every document request the page makes: a full page load or a native post. */
function documentRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") seen.push(`${request.method()} ${request.url()}`);
  });
  return seen;
}

// The layout's counter answers a click only once the page has hydrated.
async function hydrated(page: Page): Promise<void> {
  const count = page.getByTestId("layout-count");
  await expect(async () => {
    const before = Number(await count.textContent());
    await page.getByTestId("layout-counter").click();
    await expect(count).toHaveText(String(before + 1), { timeout: 500 });
  }).toPass();
}

export function formPostCases(): void {
  test.describe("with JavaScript off", () => {
    test.use({ javaScriptEnabled: false });

    test("an error re-renders with the values kept, then success redirects once", async ({
      page,
      request,
    }) => {
      await page.goto("/forms");
      await page.getByTestId("handle").fill("ad");
      await page.getByTestId("email").fill("nope");
      const invalid = page.waitForResponse(
        (res) => res.request().method() === "POST" && res.url().endsWith("/forms"),
      );
      await page.getByTestId("create").click();
      expect((await invalid).status()).toBe(422);
      await expect(page.getByTestId("handle-error")).toHaveText("At least 3 characters.");
      await expect(page.getByTestId("email-error")).toHaveText("That is not an email address.");
      await expect(page.getByTestId("handle")).toHaveValue("ad");
      await expect(page.getByTestId("email")).toHaveValue("nope");

      const before = await signupCount(request);
      await page.getByTestId("handle").fill(uniqueHandle());
      await page.getByTestId("email").fill("ada@fast.dev");
      await page.getByTestId("create").click();
      await expect(page).toHaveURL(/\/forms\/welcome$/);
      await expect(page.getByTestId("welcome")).toHaveText("Welcome");
      expect(await signupCount(request)).toBe(before + 1);

      // Post, redirect, get: a reload asks for the welcome page again, nothing more.
      await page.reload();
      await expect(page.getByTestId("welcome")).toHaveText("Welcome");
      expect(await signupCount(request)).toBe(before + 1);
    });

    test("an action that throws shows submitError", async ({ page }) => {
      await page.goto("/forms");
      await page.getByTestId("handle").fill("taken");
      await page.getByTestId("email").fill("ada@fast.dev");
      await page.getByTestId("create").click();
      await expect(page.getByTestId("submit-error")).toHaveText("That handle is taken.");
      await expect(page.getByTestId("handle")).toHaveValue("taken");
    });
  });

  test.describe("with JavaScript on", () => {
    test("validates on the client, calls the action over RPC, no page load", async ({
      page,
      request,
    }) => {
      const documents = documentRequests(page);
      const rpcCalls: string[] = [];
      page.on("request", (req) => {
        if (req.url().includes("/__fast/rpc")) rpcCalls.push(req.method());
      });
      await page.goto("/forms");
      await hydrated(page);
      await page.getByTestId("handle").fill("ad");
      await page.getByTestId("handle").blur();
      await expect(page.getByTestId("handle-error")).toHaveText("At least 3 characters.");
      await page.getByTestId("create").click();
      await expect(page.getByTestId("email-error")).toHaveText("That is not an email address.");
      expect(rpcCalls).toEqual([]);

      const before = await signupCount(request);
      await page.getByTestId("handle").fill(uniqueHandle());
      await page.getByTestId("email").fill("ada@fast.dev");
      await page.getByTestId("create").click();
      await expect(page.getByTestId("welcome")).toHaveText("Welcome");
      await expect(page).toHaveURL(/\/forms\/welcome$/);
      expect(rpcCalls).toEqual(["POST"]);
      expect(await signupCount(request)).toBe(before + 1);
      // Only the first load was a document: no native post, no full page load.
      expect(documents).toHaveLength(1);
    });

    test("a native post's re-render hydrates with the posted values and errors", async ({
      page,
    }) => {
      await page.goto("/forms");
      await hydrated(page);
      await page.getByTestId("handle").fill("ad");
      await page.getByTestId("handle").blur();
      await expect(page.getByTestId("handle-error")).toBeVisible();
      // form.submit() skips the submit event: the post a page whose script failed makes.
      const posted = page.waitForResponse(
        (res) => res.request().method() === "POST" && res.url().endsWith("/forms"),
      );
      await page.getByTestId("signup").evaluate((form) => (form as HTMLFormElement).submit());
      expect((await posted).status()).toBe(422);
      await page.waitForLoadState("load");
      await hydrated(page);
      await expect(page.getByTestId("handle")).toHaveValue("ad");
      await expect(page.getByTestId("handle-error")).toHaveText("At least 3 characters.");
      // Hydrated from the posted state: fixing the field clears its error in place.
      await page.getByTestId("handle").fill("ada");
      await page.getByTestId("handle").blur();
      await expect(page.getByTestId("handle-error")).toHaveCount(0);
      await expect(page.getByTestId("email-error")).toHaveText("That is not an email address.");
    });

    test("an action that throws shows submitError, still no page load", async ({ page }) => {
      const documents = documentRequests(page);
      await page.goto("/forms");
      await hydrated(page);
      await page.getByTestId("handle").fill("taken");
      await page.getByTestId("email").fill("ada@fast.dev");
      await page.getByTestId("create").click();
      await expect(page.getByTestId("submit-error")).toHaveText("That handle is taken.");
      expect(documents).toHaveLength(1);
    });
  });
}
