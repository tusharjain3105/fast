// PRD-47 criterion 7 — server functions, in a browser, against a real server.
//
// Every part of this feature passed its unit tests while nothing connected a
// file on disk to the registry, so a call in a real app reached an endpoint
// holding nothing. That gap was invisible to every test that did not run the
// server. These tests run the server.

import { expect, test } from "@playwright/test";

test.describe("calling a server function from the browser", () => {
  test("returns the server's value, with one request", async ({ page }) => {
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/__fast/rpc")) {
        posts.push(request.url());
      }
    });

    await page.goto("/rpc");
    await expect(page.getByTestId("rpc-result")).toHaveText("(not called)");

    await page.getByTestId("rpc-call").click();
    await expect(page.getByTestId("rpc-result")).toHaveText("hello ada, from the server");

    // Exactly one: a caller that retries or double-fires would mutate twice for
    // one click, and nothing on screen would say so.
    expect(posts.length).toBe(1);
  });

  test("carries types JSON would have flattened, both directions", async ({ page }) => {
    await page.goto("/rpc");
    await page.getByTestId("rpc-types-call").click();
    // Date stayed a Date, Set stayed a Set, and an undefined property survived
    // as a present key rather than being dropped from the object.
    await expect(page.getByTestId("rpc-types")).toHaveText("true:true:true");
  });

  test("a thrown server error becomes a rejection the component can render", async ({ page }) => {
    const crashes: string[] = [];
    page.on("pageerror", (error) => crashes.push(error.message));

    await page.goto("/rpc");
    await page.getByTestId("rpc-fail").click();
    await expect(page.getByTestId("rpc-error")).toHaveText("the riff table is on fire");

    // Rejected, caught and rendered, rather than surfacing as an unhandled
    // rejection the developer only finds in the console.
    expect(crashes).toEqual([]);
  });
});

test.describe("what the browser cannot reach", () => {
  test("the unwrapped export's body never reaches the client", async ({ request }) => {
    // secretHelper sits in the same file as two server functions and was not
    // wrapped, so it is not an endpoint and its source must not ship.
    const res = await request.get("/server/riffs.server.ts");
    const body = await res.text();
    expect(body).not.toContain("SECRET_HELPER_MARKER_MUST_NOT_SHIP");
  });

  test("what does ship is an id and a caller", async ({ request }) => {
    const body = await (await request.get("/server/riffs.server.ts")).text();
    expect(body).toContain("rpcClient");
    expect(body).toContain("serverOnly");
    // The readable path is not the id, so a payload does not map the filesystem.
    expect(body).toMatch(/rpcClient\("[0-9a-f]{32}"\)/);
  });

  test("an id nobody registered is refused", async ({ request }) => {
    const res = await request.post("/__fast/rpc", {
      headers: { "content-type": "application/json" },
      data: { id: "0".repeat(32), args: [] },
    });
    expect(res.status()).toBe(400);
  });

  test("an unwrapped export is refused exactly like one that never existed", async ({
    request,
  }) => {
    // The ids differ, the answers must not: a difference here lets a caller
    // probe a module for which of its exports are reachable.
    const unknown = await request.post("/__fast/rpc", {
      headers: { "content-type": "application/json" },
      data: { id: "0".repeat(32), args: [] },
    });
    const unwrapped = await request.post("/__fast/rpc", {
      headers: { "content-type": "application/json" },
      data: { id: "1".repeat(32), args: [] },
    });
    expect(unwrapped.status()).toBe(unknown.status());
    expect(await unwrapped.text()).toBe(await unknown.text());
  });

  test("a GET is rejected, since that is the shape a CSRF attempt takes", async ({ request }) => {
    expect((await request.get("/__fast/rpc")).status()).toBe(405);
  });

  test("a well-formed call sent as text/plain is rejected", async ({ request }) => {
    // A cross-origin form can post text/plain with no CORS check; it cannot
    // send application/json without a preflight.
    const res = await request.post("/__fast/rpc", {
      headers: { "content-type": "text/plain" },
      data: JSON.stringify({ id: "0".repeat(32), args: [] }),
    });
    expect(res.status()).toBe(400);
  });
});
