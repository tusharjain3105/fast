// PRD-106: files in the fixture's public/ folder, served at the site root by `fast dev`.
// tests/e2e-prod/public-dir.spec.ts runs the same checks against `fast start`.
import { expect, test } from "@playwright/test";

test.describe("public/ folder", () => {
  test("robots.txt is served as text at the site root", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/plain");
    expect(response.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
    expect(await response.text()).toBe("User-agent: *\nAllow: /\n");
  });

  test("public/.well-known/ is served", async ({ request }) => {
    const response = await request.get("/.well-known/security.txt");
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe("Contact: mailto:security@example.com\n");
  });

  test("an image from public/ loads in the page", async ({ page }) => {
    await page.goto("/public-files");
    const pixel = page.getByTestId("pixel");
    await expect(pixel).toBeVisible();
    await expect
      .poll(() => pixel.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
      .toBe(8);
  });

  test("a repeat request with the ETag is a 304", async ({ request }) => {
    const first = await request.get("/images/pixel.png");
    expect(first.headers()["content-type"]).toBe("image/png");
    const etag = first.headers()["etag"] ?? "";
    expect(etag).not.toBe("");
    const again = await request.get("/images/pixel.png", { headers: { "If-None-Match": etag } });
    expect(again.status()).toBe(304);
  });
});
