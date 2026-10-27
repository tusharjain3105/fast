// PRD-150 (U1): a refresh lands on the run's real step, already rendered by the server,
// and hydration adopts it. Task 2: the page sends its events through the handle and the
// endpoint (U2, U16, U17, U18), and the visitor's run id never reaches the page (9a).
// Task 3: every open tab of the run follows it live over SSE (U4), and isPending(event).
import { expect, type Page, test } from "@playwright/test";

function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "warning" || msg.type() === "error") problems.push(msg.text());
  });
  return problems;
}

// The page's live stream is open: its response headers arrived. An open stream never
// lets the network go idle, so pages with a run wait for this instead.
function streamOpen(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/wizard" && r.status() === 200,
  );
}

async function begin(page: Page, name: string): Promise<void> {
  await page.goto("/flow-page");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("flow-name").fill(name);
  await page.getByTestId("flow-begin").click();
  await expect(page.getByTestId("flow-step")).toHaveText(`Details for ${name}`);
}

test.describe("flow.use(): the first paint is the run's real step", () => {
  test("no run yet: the initial step", async ({ page }) => {
    const res = await page.goto("/flow-page");
    expect(await res?.text()).toContain("Start</h1>");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
  });

  test("two steps by clicking, then a reload: the server's HTML already shows the step", async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await begin(page, "Grace");
    await page.getByTestId("flow-next").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Grace");

    const res = await page.reload();
    const html = (await res?.text()) ?? "";
    // In the served HTML itself: no first step, no flash, no loading state.
    expect(html).toContain("Review");
    expect(html).toContain("Grace");
    expect(html).not.toContain("Start</h1>");
    await expect(page.getByTestId("flow-step")).toHaveText("Review Grace");

    // 9a: the run id is in the HttpOnly cookie and nowhere in the page.
    const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("fast-flow-wizard"));
    expect(cookie?.httpOnly).toBe(true);
    expect(html).not.toContain(cookie?.value as string);
    expect(await page.evaluate(() => document.cookie)).not.toContain("fast-flow-wizard");

    // Hydration adopted the page: its handlers work and nothing complained.
    await page.getByTestId("flow-click").click();
    await expect(page.getByTestId("flow-click")).toHaveText("clicked 1");
    expect(problems).toEqual([]);
  });

  test("a client navigation renders the step from the server partial", async ({ page }) => {
    const problems = watchProblems(page);
    await begin(page, "Linus");
    await page.goto("/flow-page/from");
    const partial = page.waitForResponse((r) => r.url().includes("/__fast/nav/flow-page"));
    await page.getByTestId("to-flow").click();
    expect((await partial).status()).toBe(200);
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Linus");
    expect(problems).toEqual([]);
  });

  test("a client navigation to a page reaching the flow only through a component: a clear error", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/flow-page/from");
    await expect(page.getByTestId("to-indirect")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByTestId("to-indirect").click();
    await expect
      .poll(() => errors.join("\n"))
      .toContain('flow "wizard": this page rendered without the server\'s state for use()');
    expect(errors.join("\n")).toContain('export const navigation = "server"');
  });
});

test.describe("run.send() and run.event(): events through the endpoint", () => {
  test("input errors from the schema show next to the field, and the step stays", async ({
    page,
  }) => {
    await page.goto("/flow-page");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-error")).toHaveText("Enter a name");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
  });

  test("U2: a double click applies once", async ({ page }) => {
    await begin(page, "Ada");
    await page.getByTestId("flow-bump").dblclick();
    await expect(page.getByTestId("flow-status")).toHaveText("idle");
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
    await page.reload();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
  });

  test("U16: pending at once, and after 8 s a still-working note; the step waits for the server", async ({
    page,
  }) => {
    await page.clock.install();
    await begin(page, "Slow");
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_fast/flow/wizard/next", async (route) => {
      await held;
      await route.continue();
    });
    await page.getByTestId("flow-next").click();
    await expect(page.getByTestId("flow-status")).toHaveText("pending");
    await expect(page.getByTestId("flow-next")).toBeDisabled();
    // isPending("next"), not "bump": only that event is on its way.
    await expect(page.getByTestId("flow-pending-events")).toHaveText("next");
    await page.clock.fastForward(8_000);
    await expect(page.getByTestId("flow-status")).toHaveText("pending still working");
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Slow");
    release();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Slow");
    await expect(page.getByTestId("flow-status")).toHaveText("idle");
    await expect(page.getByTestId("flow-pending-events")).toHaveText("");
  });

  test("U17: offline after the resends; back online it resends once and moves on", async ({
    page,
    context,
  }) => {
    await page.clock.install();
    await begin(page, "Offline");
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/_fast/flow/wizard/bump")) {
        sent.push(JSON.parse(request.postData() ?? "{}").eventId as string);
      }
    });
    await context.setOffline(true);
    await page.getByTestId("flow-bump").click();
    for (const wait of [1_000, 2_000, 4_000]) {
      await expect.poll(() => sent.length).toBeGreaterThan(0);
      await page.clock.fastForward(wait);
    }
    await expect(page.getByTestId("flow-error-state")).toHaveText("offline");
    await context.setOffline(false);
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
    await expect(page.getByTestId("flow-error-state")).toHaveText("");
    // Every attempt carried the one event id the click made.
    expect(new Set(sent).size).toBe(1);
    await page.reload();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
  });

  test("10a: a per-user flow signed out renders its first step; the first event answers 401", async ({
    page,
  }) => {
    await page.goto("/flow-page/user");
    await expect(page.getByTestId("flow-step")).toHaveText("intro");
    await page.waitForLoadState("networkidle");
    const answer = page.waitForResponse((r) => r.url().includes("/_fast/flow/user-profile/start"));
    await page.getByTestId("flow-start").click();
    expect((await answer).status()).toBe(401);
    await expect(page.getByTestId("flow-error-state")).toHaveText("unauthorized");
    await expect(page.getByTestId("flow-step")).toHaveText("intro");
  });

  test("the first answer lost: the resend finds the same run and its cookie comes back", async ({
    page,
    context,
  }) => {
    await page.goto("/flow-page");
    await page.waitForLoadState("networkidle");
    const sent: string[] = [];
    let lost = false;
    await page.route("**/_fast/flow/wizard/begin", async (route) => {
      sent.push(JSON.parse(route.request().postData() ?? "{}").eventId as string);
      if (lost) return route.continue();
      lost = true;
      // The server applies it and sets the cookie; the browser never sees the answer.
      await route.fetch();
      await route.abort("connectionreset");
    });
    await page.getByTestId("flow-name").fill("Lost");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Lost");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    const cookie = (await context.cookies()).find((c) => c.name.endsWith("fast-flow-wizard"));
    expect(cookie?.httpOnly).toBe(true);
    const res = await page.reload();
    expect(await res?.text()).toContain("Lost");
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Lost");
  });

  test("U18: a stale tab acting after another moved on shows the current step and a notice", async ({
    context,
  }) => {
    const first = await context.newPage();
    await begin(first, "Tabs");
    const second = await context.newPage();
    // Its live stream cut, as on a flaky network, so it stays on the old step.
    await second.route("**/_fast/flow/wizard", (route) => route.abort());
    await second.goto("/flow-page");
    await expect(second.getByTestId("flow-step")).toHaveText("Details for Tabs");
    await second.waitForLoadState("networkidle");

    await first.getByTestId("flow-next").click();
    await expect(first.getByTestId("flow-step")).toHaveText("Review Tabs");

    const answer = second.waitForResponse((r) => r.url().includes("/_fast/flow/wizard/next"));
    await second.getByTestId("flow-next").click();
    expect((await answer).status()).toBe(409);
    await expect(second.getByTestId("flow-step")).toHaveText("Review Tabs");
    await expect(second.getByTestId("flow-notice")).toHaveText("This step was already completed");
  });
});

test.describe("live updates: every open tab of the run follows it (FR5)", () => {
  test("U4: acting in one tab updates the other within a second, both ways", async ({
    context,
  }) => {
    const first = await context.newPage();
    await begin(first, "Live");
    const second = await context.newPage();
    const open = streamOpen(second);
    await second.goto("/flow-page");
    await open;
    await expect(second.getByTestId("flow-step")).toHaveText("Details for Live");

    await first.getByTestId("flow-bump").click();
    await expect(second.getByTestId("flow-bumps")).toHaveText("bumps 1", { timeout: 1_000 });
    await first.getByTestId("flow-next").click();
    await expect(second.getByTestId("flow-step")).toHaveText("Review Live", { timeout: 1_000 });

    await second.getByTestId("flow-back").click();
    await expect(first.getByTestId("flow-step")).toHaveText("Details for Live", {
      timeout: 1_000,
    });
    // The pushed tab shows no stale-tab notice: it never acted on an old step.
    await expect(second.getByTestId("flow-notice")).toHaveText("");
  });

  test("a dropped stream reconnects and catches up on what it missed", async ({ context }) => {
    const first = await context.newPage();
    await begin(first, "Drop");
    const second = await context.newPage();
    let cut = true;
    await second.route("**/_fast/flow/wizard", (route) =>
      cut ? route.abort() : route.continue(),
    );
    await second.goto("/flow-page");
    await expect(second.getByTestId("flow-step")).toHaveText("Details for Drop");
    await first.getByTestId("flow-next").click();
    await expect(first.getByTestId("flow-step")).toHaveText("Review Drop");
    await expect(second.getByTestId("flow-step")).toHaveText("Details for Drop");
    cut = false;
    // The next dial's first message is the run now.
    await expect(second.getByTestId("flow-step")).toHaveText("Review Drop", { timeout: 12_000 });
  });

  test("a page that never calls use() opens no stream", async ({ page }) => {
    const streams: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/_fast/flow")) streams.push(request.url());
    });
    await page.goto("/flow-page/from");
    await page.waitForLoadState("networkidle");
    expect(streams).toEqual([]);
  });
});
