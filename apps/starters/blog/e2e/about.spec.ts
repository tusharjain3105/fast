import { expect, test } from "@playwright/test";

// routes/about.md is a page: rendered in the layout, titled from its frontmatter, and
// reached from the nav (PRD-164).
test.describe("Fast Blog - about page", () => {
  test("renders the Markdown page in the layout, with its title and description", async ({
    page,
    request,
  }) => {
    const html = await (await request.get("/about")).text();
    expect(html).toContain('<meta name="description" content="Who writes this blog');

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await page.getByTestId("nav-about").click();
    await expect(page.locator("main h1")).toHaveText("About this blog");
    await expect(page).toHaveTitle("About | Blog");
    await expect(page.locator("main").getByRole("link", { name: "the articles" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(errors).toEqual([]);
  });
});
