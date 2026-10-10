// PRD-74 FR3: a socket export on a route file, refused or admitted by its upgrade hook.
import { expect, test } from "@playwright/test";

const UPGRADE = {
  Upgrade: "websocket",
  Connection: "Upgrade",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  "Sec-WebSocket-Version": "13",
};

test.describe("socket export", () => {
  test("one URL serves the page, GET and the socket", async ({ page, request }) => {
    const api = await request.get("/chat", { headers: { Accept: "application/json" } });
    expect(await api.json()).toEqual({ room: "chat" });

    await page.goto("/chat");
    await expect(page.getByTestId("chat-status")).toHaveText("open");
    await page.getByTestId("chat-send").click();
    await expect(page.getByTestId("chat-last")).toHaveText("guest: hello");
  });

  test("an upgrade hook that throws error(401) refuses the socket", async ({ request }) => {
    const res = await request.get("/chat", { headers: UPGRADE });
    expect(res.status()).toBe(401);
    expect(await res.text()).toBe("Sign in to chat");
  });

  test("a message that fails the receive schema is answered, not delivered", async ({ page }) => {
    await page.goto("/chat");
    const reply = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/chat?token=ok`);
          ws.onopen = () => ws.send(JSON.stringify({ wrong: true }));
          ws.onmessage = (event) => resolve(String(event.data));
        }),
    );
    expect(JSON.parse(reply)).toMatchObject({ error: "invalid message" });
  });

  // Review Focus 5: middleware covering the URL guards the socket too.
  test("a middleware covering the socket URL refuses the upgrade", async ({ request }) => {
    const refused = await request.get("/guarded/live", { headers: UPGRADE });
    expect(refused.status()).toBe(403);
  });

  test("a socket the middleware lets through opens", async ({ page }) => {
    await page.goto("/");
    const hello = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/guarded/live?pass=1`);
          ws.onmessage = (event) => resolve(String(event.data));
        }),
    );
    expect(JSON.parse(hello)).toEqual({ hello: "guarded" });
  });

  test("a socket opens through a middleware that wraps the response from next()", async ({
    page,
  }) => {
    await page.goto("/");
    const hello = await page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const ws = new WebSocket(`ws://${location.host}/wrapped/live`);
          ws.onmessage = (event) => resolve(String(event.data));
          ws.onerror = () => reject(new Error("socket refused"));
        }),
    );
    expect(JSON.parse(hello)).toEqual({ hello: "wrapped" });
  });

  test("a socket whose open throws is closed with 1011 and the server keeps serving", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const code = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/broken-socket`);
          ws.onclose = (event) => resolve(event.code);
        }),
    );
    expect(code).toBe(1011);
    expect((await request.get("/")).status()).toBe(200);
  });
});
