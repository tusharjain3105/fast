import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "riffline-demo-password";

async function signIn(page: Page, handle: string): Promise<void> {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByTestId("login-identifier").fill(handle);
  await page.getByTestId("login-password").fill(PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("nav-me")).toContainText(`@${handle}`);
}

test.describe("signing in", () => {
  test("rejects a wrong password without saying which part was wrong", async ({ page }) => {
    await page.goto("/login");
    await page.getByTestId("login-identifier").fill("ada");
    await page.getByTestId("login-password").fill("not the password");
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("login-error")).toBeVisible();
    const wrongPassword = await page.getByTestId("login-error").textContent();

    await page.getByTestId("login-identifier").fill("nobody-has-this-handle");
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("login-error")).toHaveText(wrongPassword!);
  });

  test("signs in and shows the account in the nav", async ({ page }) => {
    await signIn(page, "ada");
    await expect(page.getByTestId("nav-login")).toHaveCount(0);
  });

  test("signs out and returns to the guest nav", async ({ page }) => {
    await signIn(page, "ada");
    await page.getByTestId("nav-logout").click();
    await expect(page.getByTestId("nav-login")).toBeVisible();
  });

  test("hides the admin link from a member", async ({ page }) => {
    await signIn(page, "juno");
    await expect(page.getByTestId("nav-admin")).toHaveCount(0);
  });

  test("shows the admin link to an admin", async ({ page }) => {
    // Split from the member case rather than signing out in between: logging
    // out navigates, and starting a second navigation on top of it aborts the
    // first. That is a test-harness race, not a product behaviour worth
    // exercising here.
    await signIn(page, "ada");
    await expect(page.getByTestId("nav-admin")).toBeVisible();
  });
});

test.describe("composing", () => {
  test("asks a signed-out reader to sign in", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("composer")).toContainText("Sign in");
    await expect(page.getByTestId("composer-input")).toHaveCount(0);
  });

  test("posts a riff and shows it in the feed", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    const body = `browser probe ${Date.now()}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    await expect(page.getByTestId("riff").filter({ hasText: body })).toBeVisible();
  });

  test("counts characters in code points, not UTF-16 units", async ({ page }) => {
    // '🎸'.length is 2. A counter using it would read 20/500 for ten guitars
    // while the server counts ten.
    await signIn(page, "juno");
    await page.goto("/discover");
    await page.getByTestId("composer-input").fill("🎸".repeat(10));
    await expect(page.getByTestId("composer-counter")).toHaveText("10/500");
  });

  test("disables the button for an empty riff", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    await expect(page.getByTestId("composer-submit")).toBeDisabled();
    await page.getByTestId("composer-input").fill("   ");
    await expect(page.getByTestId("composer-submit")).toBeDisabled();
  });

  test("disables the button past the length limit", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    await page.getByTestId("composer-input").fill("a".repeat(501));
    await expect(page.getByTestId("composer-counter")).toHaveClass(/over/);
    await expect(page.getByTestId("composer-submit")).toBeDisabled();
  });

  test("links the hashtags it finds in the body", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    const marker = `tagprobe${Date.now().toString(36)}`;
    await page.getByTestId("composer-input").fill(`about #${marker}`);
    await page.getByTestId("composer-submit").click();
    const card = page.getByTestId("riff").filter({ hasText: marker });
    await expect(card.locator("a.tag")).toContainText(`#${marker}`);
  });
});

test.describe("reacting", () => {
  /**
   * Each test reacts to a riff it posted itself.
   *
   * The suite shares one database, so reacting to "the first riff in the feed"
   * makes the outcome depend on whichever test ran before: a leftover like
   * turns the first click into an un-like and the assertion fails for a reason
   * that has nothing to do with the behaviour under test.
   */
  async function postOwnRiff(page: Page, label: string) {
    await signIn(page, "juno");
    await page.goto("/discover");
    const body = `${label} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    const card = page.getByTestId("riff").filter({ hasText: body });
    await expect(card).toBeVisible();
    return card;
  }

  test("records a reaction and reflects it in the button", async ({ page }) => {
    const card = await postOwnRiff(page, "react probe");
    const like = card.getByTestId("react-like");
    await expect(like).toContainText("0");
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await expect(like).toContainText("1");
  });

  test("tapping the same reaction again takes it back", async ({ page }) => {
    const like = (await postOwnRiff(page, "untap probe")).getByTestId("react-like");
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await like.click();
    await expect(like).toHaveAttribute("aria-pressed", "false");
    await expect(like).toContainText("0");
  });

  test("switching reaction replaces rather than stacks", async ({ page }) => {
    const card = await postOwnRiff(page, "switch probe");
    await card.getByTestId("react-like").click();
    await expect(card.getByTestId("react-like")).toHaveAttribute("aria-pressed", "true");
    await card.getByTestId("react-dislike").click();
    await expect(card.getByTestId("react-dislike")).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByTestId("react-like")).toHaveAttribute("aria-pressed", "false");
    await expect(card.getByTestId("react-like")).toContainText("0");
  });

  test("tells a signed-out reader to sign in rather than failing silently", async ({ page }) => {
    await page.goto("/discover");
    await page.getByTestId("riff").first().getByTestId("react-like").click();
    await expect(page.getByTestId("riff-error").first()).toContainText("Sign in");
  });
});

test.describe("threads and quotes", () => {
  test("replies appear under the riff", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    await page.getByTestId("open-thread").first().click();
    await expect(page.getByTestId("thread-root")).toBeVisible();
    const body = `reply probe ${Date.now()}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    await expect(page.getByTestId("riff").filter({ hasText: body })).toBeVisible();
  });

  test("a quote renders the riff it quotes", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    await page.getByTestId("quote-riff").first().click();
    const body = `quote probe ${Date.now()}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    await page.goto("/discover");
    const card = page.getByTestId("riff").filter({ hasText: body });
    await expect(card.getByTestId("quoted-riff")).toBeVisible();
  });
});

test.describe("moderation", () => {
  test("an author sees a delete control on their own riff only", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    const body = `delete probe ${Date.now()}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    const mine = page.getByTestId("riff").filter({ hasText: body });
    await expect(mine.getByTestId("delete-riff")).toBeVisible();

    const someoneElse = page.getByTestId("riff").filter({ hasText: "borrow checker" });
    await expect(someoneElse.getByTestId("delete-riff")).toHaveCount(0);
  });

  test("a moderator sees a delete control on anyone's riff", async ({ page }) => {
    await signIn(page, "kavi");
    await page.goto("/discover");
    const someoneElse = page.getByTestId("riff").filter({ hasText: "borrow checker" });
    await expect(someoneElse.getByTestId("delete-riff")).toBeVisible();
  });

  test("deleting removes the riff from the feed", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/discover");
    const body = `remove probe ${Date.now()}`;
    await page.getByTestId("composer-input").fill(body);
    await page.getByTestId("composer-submit").click();
    const card = page.getByTestId("riff").filter({ hasText: body });
    await expect(card).toBeVisible();
    await card.getByTestId("delete-riff").click();
    await expect(card).toHaveCount(0);
  });

  test("the admin page turns a member away", async ({ page }) => {
    // Hiding the panel is presentation; the routes behind it re-check. This is
    // the presentation half.
    await signIn(page, "juno");
    await page.goto("/admin");
    await expect(page.getByTestId("admin-denied")).toBeVisible();
  });

  test("an admin can promote someone", async ({ page }) => {
    await signIn(page, "ada");
    await page.goto("/admin");
    await page.getByTestId("admin-handle").fill("wren");
    await page.getByTestId("admin-role").selectOption("moderator");
    await page.getByTestId("admin-assign").click();
    await expect(page.getByTestId("admin-message")).toContainText("moderator");
  });

  test("an admin cannot demote themselves while they are the only one", async ({ page }) => {
    await signIn(page, "ada");
    await page.goto("/admin");
    await page.getByTestId("admin-handle").fill("ada");
    await page.getByTestId("admin-role").selectOption("member");
    await page.getByTestId("admin-assign").click();
    await expect(page.getByTestId("admin-error")).toContainText("last admin");
  });

  test("a moderator gets no role controls, only suspension", async ({ page }) => {
    await signIn(page, "kavi");
    await page.goto("/admin");
    await expect(page.getByTestId("admin-ban")).toBeVisible();
    await expect(page.getByTestId("admin-assign")).toHaveCount(0);
  });
});

test.describe("following", () => {
  test("following a hashtag from its page", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/tag/rust");
    await expect(page.getByTestId("tag-title")).toContainText("#rust");
    await page.getByTestId("follow-tag").click();
    await expect(page.getByTestId("follow-tag")).toHaveText("Following");
  });

  test("following someone from their profile updates the count", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/u/tomas");
    await expect(page.getByTestId("profile-name")).toBeVisible();
    const before = Number((await page.getByTestId("follower-count").textContent()) ?? "0");
    await page.getByTestId("follow-user").click();
    await expect(page.getByTestId("follower-count")).toHaveText(String(before + 1));
  });

  test("offers no follow button on your own profile", async ({ page }) => {
    await signIn(page, "juno");
    await page.goto("/u/juno");
    await expect(page.getByTestId("follow-user")).toHaveCount(0);
  });

  test("says so plainly for a handle that does not exist", async ({ page }) => {
    await page.goto("/u/nobody-has-this-handle");
    await expect(page.getByTestId("no-such-user")).toBeVisible();
  });
});

test.describe("realtime", () => {
  test("reports a live connection", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("live-status")).toHaveText("Live");
    await expect(page.getByTestId("live-dot")).toHaveClass(/on/);
  });

  test("offers new riffs rather than reordering under the reader", async ({ page, browser }) => {
    // A feed that splices new rows in while someone is mid-read is the most
    // irritating thing a live feed can do, so the page waits to be asked.
    await page.goto("/discover");
    await expect(page.getByTestId("live-status")).toHaveText("Live");
    const before = await page.getByTestId("riff").count();

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, "wren");
    await otherPage.goto("/discover");
    await otherPage.getByTestId("composer-input").fill(`realtime probe ${Date.now()}`);
    await otherPage.getByTestId("composer-submit").click();

    await expect(page.getByTestId("new-riffs-banner")).toBeVisible({ timeout: 10_000 });
    expect(await page.getByTestId("riff").count()).toBe(before);

    await page.getByTestId("new-riffs-banner").click();
    await expect(page.getByTestId("new-riffs-banner")).toHaveCount(0);
    expect(await page.getByTestId("riff").count()).toBeGreaterThan(before);
    await other.close();
  });

  test("counts the readers connected right now", async ({ page, browser }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("presence-count")).toContainText("here");
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await otherPage.goto("/discover");
    await expect(page.getByTestId("presence-count")).toContainText("2 here", { timeout: 10_000 });
    await other.close();
    await expect(page.getByTestId("presence-count")).toContainText("1 here", { timeout: 10_000 });
  });
});
