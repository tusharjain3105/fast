// PRD-127: a direct load and every client navigation show the same description and Open
// Graph tags, in client and server navigation modes; hydration keeps the server's.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** Waits for hydration: the layout's counter answers a click only once it is live. */
async function hydrated(page: Page): Promise<void> {
  const counter = page.getByTestId("seo-counter");
  const before = Number(await counter.textContent());
  await counter.click();
  await expect(counter).toHaveText(String(before + 1));
}

async function expectTags(page: Page, description: string, title: string): Promise<void> {
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", description);
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    description,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "website");
  // One of each, however many navigations came before.
  await expect(page.locator('meta[name="description"]')).toHaveCount(1);
  await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
}

test.describe("SEO tags", () => {
  test("a direct load: the page's description, from its loader data", async ({ page }) => {
    await page.goto("/seo/item/7");
    await expectTags(page, "About Item 7", "Item 7");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://cdn.example.com/item.png",
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
  });

  test("client navigation updates the description and Open Graph tags in every mode", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto("/seo");
    await hydrated(page);
    await expectTags(page, "The SEO home page", "SEO home");

    const steps = [
      ["seo-item", "Item 7", "About Item 7", "Item 7"],
      ["seo-server", "server", "Sent with the server partial", "Server page"],
      ["seo-static", "static", "A pre-rendered page", "Static page"],
      ["seo-plain", "plain", "The SEO section", "Fast App"],
      ["seo-home", "home", "The SEO home page", "SEO home"],
    ] as const;
    for (const [link, text, description, title] of steps) {
      await page.getByTestId(link).click();
      await expect(page.getByTestId("seo-page")).toHaveText(text);
      await expectTags(page, description, title);
    }
    // Leaving a page with an image takes its image and large card away.
    await page.getByTestId("seo-item").click();
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
    await page.getByTestId("seo-plain").click();
    await expect(page.getByTestId("seo-page")).toHaveText("plain");
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary");
    // Still the same layout: no full load happened.
    await expect(page.getByTestId("seo-counter")).toHaveText("1");
    expect(errors).toEqual([]);
  });
});
