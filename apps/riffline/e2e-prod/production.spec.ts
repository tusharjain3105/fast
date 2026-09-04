import { expect, test } from "@playwright/test";

/**
 * What a built Fast app actually serves.
 *
 * Before PRD-39 this table read: page 200, every API route 404, websocket 404,
 * and two cases returning 200 with an HTML body where JSON or a 405 was due.
 * The dev suites passed throughout, because nothing ran `fast start`.
 *
 * These assertions are deliberately the same behaviours the dev suite checks.
 * The value is not in testing something new; it is in testing the same thing in
 * the environment that ships.
 */

test.describe("pages", () => {
  test("renders server-side", async ({ page }) => {
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
  });

  test("hydrates without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/discover");
    await expect(page.getByTestId("riff").first()).toBeVisible();
    await page.waitForTimeout(800);
    expect(errors).toEqual([]);
  });
});

test.describe("API routes", () => {
  test("GET returns JSON", async ({ request }) => {
    const res = await request.get("/api/riffs?scope=discover", {
      headers: { Accept: "application/json" },
    });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    expect((await res.json()).riffs.length).toBeGreaterThan(0);
  });

  test("POST reaches its handler", async ({ request }) => {
    const res = await request.post("/api/auth/login", {
      data: { identifier: "ada", password: "riffline-demo-password" },
    });
    expect(res.status()).toBe(200);
    expect((await res.json()).user.handle).toBe("ada");
  });

  test("a rejected POST still comes from the handler, not a page", async ({ request }) => {
    const res = await request.post("/api/auth/login", {
      data: { identifier: "ada", password: "wrong" },
    });
    expect(res.status()).toBe(401);
    expect(res.headers()["content-type"]).toContain("application/json");
  });

  test("an unknown API path is a 404, not a rendered page", async ({ request }) => {
    const res = await request.get("/api/does-not-exist", {
      headers: { Accept: "application/json" },
    });
    expect(res.status()).toBe(404);
  });
});

test.describe("request discrimination", () => {
  test("a navigation renders the page", async ({ page }) => {
    await page.goto("/hashtags");
    await expect(page.getByTestId("hashtags-table")).toBeVisible();
  });

  test("a fetch with no Accept header gets JSON", async ({ page }) => {
    // The case an Accept-only rule reads as a document request. In production
    // it used to return an HTML page with a 200, so a client checking res.ok
    // believed it had data.
    await page.goto("/hashtags");
    const body = await page.evaluate(async () => {
      const res = await fetch("/hashtags");
      return { type: res.headers.get("content-type"), text: (await res.text()).slice(0, 40) };
    });
    expect(body.type).toContain("application/json");
    expect(body.text).toContain('"tags"');
  });

  test("a client without Sec-Fetch headers still gets the page", async ({ request }) => {
    const res = await request.get("/hashtags", { headers: { Accept: "*/*" } });
    expect(res.headers()["content-type"]).toContain("text/html");
  });

  test("POST on a unified route reaches the handler", async ({ request }) => {
    const res = await request.post("/hashtags", { data: { tag: "rust" } });
    expect(res.headers()["content-type"]).toContain("application/json");
    expect(res.status()).toBe(401);
  });

  test("an unhandled method returns 405 with Allow", async ({ request }) => {
    // Previously 200 with a rendered page, which is the worst of both.
    const res = await request.fetch("/hashtags", { method: "PUT" });
    expect(res.status()).toBe(405);
    expect(res.headers().allow).toBe("GET, HEAD, POST");
  });
});

test.describe("websockets", () => {
  test("an upgrade succeeds and the socket receives events", async ({ page }) => {
    await page.goto("/discover");
    const result = await page.evaluate(
      () =>
        new Promise<{ open: boolean; message: string | null }>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/live`);
          let open = false;
          const done = (message: string | null) => {
            ws.close();
            resolve({ open, message });
          };
          ws.onopen = () => {
            open = true;
          };
          ws.onmessage = (e) => done(String(e.data));
          ws.onerror = () => done(null);
          setTimeout(() => done(null), 8000);
        }),
    );
    expect(result.open).toBe(true);
    expect(result.message).toContain("presence:count");
  });
});

test.describe("the manifest", () => {
  test("carries the API routes, not just pages", async ({ request }) => {
    // The root cause of every 404 above: the manifest was built from scanPages,
    // which matches .tsx, and every handler under pages/api is .ts.
    for (const path of ["/api/riffs?scope=discover", "/api/reaction-kinds"]) {
      const res = await request.get(path, { headers: { Accept: "application/json" } });
      expect(res.status(), `${path} should be served`).toBe(200);
    }
  });
});
