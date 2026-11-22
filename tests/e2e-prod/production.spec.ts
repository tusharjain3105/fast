import { expect, test } from "@playwright/test";

/**
 * What a built Fast app actually serves, against the e2e fixture app.
 *
 * Before PRD-39 this table read: page 200, every API route 404, websocket 404,
 * and two cases returning 200 with an HTML body where JSON or a 405 was due.
 * The dev suites passed throughout, because nothing ran `fast start`.
 *
 * These assertions are deliberately behaviours the dev suites also check. The
 * value is not in testing something new; it is in testing the same thing in the
 * environment that ships. It runs against the e2e fixture so it does not depend
 * on a demo app.
 */

test.describe("routes", () => {
  test("renders server-side", async ({ request }) => {
    const res = await request.get("/user/7");
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('data-testid="user-heading"');
  });

  test("hydrates without console errors, and handles events", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    expect(errors).toEqual([]);
  });

  test("a page importing a type without `type` hydrates (PRD-99)", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/type-import");
    await page.getByTestId("type-import-click").click();
    await expect(page.getByTestId("type-import-clicks")).toHaveText("1");
    expect(errors).toEqual([]);
  });
});

test.describe("API routes", () => {
  test("GET returns JSON", async ({ request }) => {
    const res = await request.get("/api/echo?x=1", { headers: { Accept: "application/json" } });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    expect(await res.json()).toMatchObject({ ok: true, method: "GET", query: { x: "1" } });
  });

  test("POST reaches its handler", async ({ request }) => {
    const res = await request.post("/api/echo", { data: { msg: "built" } });
    expect(res.status()).toBe(200);
    expect((await res.json()).echo).toBe("built");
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
    await page.goto("/tags");
    await expect(page.getByTestId("tags-table")).toBeVisible();
  });

  test("a fetch with no Accept header gets JSON", async ({ page }) => {
    // The case an Accept-only rule reads as a document request. In production
    // it used to return an HTML page with a 200, so a client checking res.ok
    // believed it had data.
    await page.goto("/tags");
    const body = await page.evaluate(async () => {
      const res = await fetch("/tags");
      return { type: res.headers.get("content-type"), text: (await res.text()).slice(0, 40) };
    });
    expect(body.type).toContain("application/json");
    expect(body.text).toContain('"tags"');
  });

  test("a client without Sec-Fetch headers still gets the page", async ({ request }) => {
    const res = await request.get("/tags", { headers: { Accept: "*/*" } });
    expect(res.headers()["content-type"]).toContain("text/html");
  });

  test("POST on a unified route reaches the handler, refused or not", async ({ request }) => {
    const refused = await request.post("/tags", { data: {} });
    expect(refused.status()).toBe(400);
    expect(refused.headers()["content-type"]).toContain("application/json");
    const created = await request.post("/tags", { data: { tag: "rust" } });
    expect(created.status()).toBe(201);
    expect(await created.json()).toEqual({ tag: "rust" });
  });

  test("an unhandled method returns 405 with Allow", async ({ request }) => {
    // Previously 200 with a rendered page, which is the worst of both.
    const res = await request.fetch("/tags", { method: "PUT" });
    expect(res.status()).toBe(405);
    expect(res.headers().allow).toBe("GET, HEAD, POST");
  });
});

test.describe("server functions", () => {
  test("a call from the browser reaches the server", async ({ page }) => {
    await page.goto("/rpc");
    await page.getByTestId("rpc-call").click();
    await expect(page.getByTestId("rpc-result")).toHaveText("hello ada, from the server");
  });
});

test.describe("websockets", () => {
  test("an upgrade succeeds and the socket hears from the server", async ({ page }) => {
    await page.goto("/");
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
    expect(result.message).toContain('"hello"');
  });
});

test.describe("the manifest", () => {
  test("carries the API routes, not just pages", async ({ request }) => {
    // The root cause of every 404 above: the manifest was built from scanPages,
    // which matches .tsx, and every handler under routes/api is .ts.
    for (const path of ["/api/echo", "/tags"]) {
      const res = await request.get(path, { headers: { Accept: "application/json" } });
      expect(res.status(), `${path} should be served`).toBe(200);
    }
  });
});

test.describe("dev tools are not shipped", () => {
  test("Studio does not exist in a built app", async ({ request }) => {
    expect((await request.get("/__studio")).status()).toBe(404);
  });

  // PRD-81: Studio traces are a dev tool. A built server must not record or expose them.
  test("responses carry no trace header and the trace API does not exist", async ({ request }) => {
    const page = await request.get("/");
    expect(page.status()).toBe(200);
    expect(page.headers()["x-fast-trace"]).toBeUndefined();
    expect((await request.get("/__studio/api/traces")).status()).toBe(404);
  });

  // PRD-85: no dev source tags, no mini studio and no editor endpoint in a built app.
  test("pages carry no source tags and no mini studio", async ({ page, request }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toMatch(/data-fast-(src|c)=/);
    expect(html).not.toContain("startMiniStudio");
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(await page.locator("#__fast-mini-studio").count()).toBe(0);
    expect(await page.locator("[data-fast-src], [data-fast-c]").count()).toBe(0);
    expect(
      (await request.post("/__studio/api/open", { data: { file: "x", line: 1 } })).status(),
    ).toBe(404);
  });

  // PRD-85 task 5: the bridge, its trace meta and its page headers are dev-only too.
  test("no bridge, no fast-trace meta, and no Studio route answers", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toContain("__FAST_DEVTOOLS__");
    expect(html).not.toContain("studio-bridge");
    expect(html).not.toContain('name="fast-trace"');
    for (const path of [
      "/__studio/",
      "/__studio/reactivity",
      "/__studio/api/live",
      "/__studio/live-events",
      "/__studio/api/open",
    ]) {
      expect((await request.get(path)).status(), `${path} should not exist`).toBe(404);
    }
  });

  test("pages, partials and loader data carry no route or render-mode header", async ({
    request,
  }) => {
    for (const path of ["/", "/loader/1", "/__fast/nav/server-nav", "/__fast/data/loader/1"]) {
      const res = await request.get(path);
      expect(res.status(), `${path} should be served`).toBe(200);
      const headers = res.headers();
      expect(headers["x-fast-route"], path).toBeUndefined();
      expect(headers["x-fast-render-mode"], path).toBeUndefined();
      expect(headers["x-fast-trace"], path).toBeUndefined();
    }
  });

  test("a session in the browser loads no bridge code and sees no dev header", async ({ page }) => {
    const devHeaders: string[] = [];
    const scripts: Promise<string>[] = [];
    page.on("response", (res) => {
      const headers = res.headers();
      for (const name of ["x-fast-route", "x-fast-render-mode", "x-fast-trace"]) {
        if (headers[name] !== undefined) devHeaders.push(`${name} on ${res.url()}`);
      }
      if (res.request().resourceType() === "script") scripts.push(res.text());
    });
    await page.goto("/lazy", { waitUntil: "networkidle" });
    const partial = page.waitForResponse((r) => r.url().includes("/__fast/nav/server-nav"));
    await page.getByTestId("lazy-to-served").click();
    expect((await partial).status()).toBe(200);
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const bodies = await Promise.all(scripts);
    expect(devHeaders).toEqual([]);
    expect(bodies.length).toBeGreaterThan(0);
    for (const marker of [/__studio\/reactivity/, /fast:hydrated/, /__fast_tab/, /fast-trace/]) {
      expect(
        bodies.filter((code) => marker.test(code)),
        String(marker),
      ).toEqual([]);
    }
    expect(await page.evaluate(() => "__FAST_DEVTOOLS__" in window)).toBe(false);
  });
});
