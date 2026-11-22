// PRD-161: fast dev refreshes the routes object when a route file is added or removed, without
// a restart. The server renders with the new key at once; an open page is sent the new map.
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, type Page, test } from "@playwright/test";

const ADDED = join(__dirname, "fixture-app", "routes", "routes-object", "added-late.tsx");

const ADDED_SOURCE = `import { routes } from "@fast/core";

export default function AddedLate() {
  return (
    <a href={(routes.routesObject as Record<string, string>).addedLate} data-testid="ro-added">
      added
    </a>
  );
}
`;

// The open page's own routes object: dev serves @fast/core at one URL, so this import is the
// instance the page's modules hold.
function clientAddedLate(): Promise<unknown> {
  const path = "/@fast/core/router/routes-object.ts";
  return import(path).then(
    (module: { routes: { routesObject: Record<string, unknown> } }) =>
      module.routes.routesObject.addedLate,
  );
}

async function openHydrated(page: Page): Promise<void> {
  await page.goto("/routes-object");
  await expect(async () => {
    await page.getByTestId("ro-show").click();
    await expect(page.getByTestId("ro-client-static")).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test.describe("routes object in fast dev", () => {
  test.afterEach(() => {
    if (existsSync(ADDED)) rmSync(ADDED);
  });

  test("a route added while dev runs renders from routes on the server", async ({ request }) => {
    writeFileSync(ADDED, ADDED_SOURCE);
    await expect
      .poll(async () => {
        const response = await request.get("/routes-object/added-late");
        return response.status() === 200 ? await response.text() : "";
      })
      .toContain('href="/routes-object/added-late"');
  });

  test("an open page is sent the new map, and loses the key when the file goes", async ({
    page,
  }) => {
    // Adding a page also queues a module update, which reloads a page with nothing to swap and
    // so would fetch the new map anyway. Dropping those leaves the map's own message to prove.
    await page.routeWebSocket(/\/__fast_hmr$/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (String(message).startsWith("update:")) return;
        socket.send(message);
      });
    });
    await openHydrated(page);
    await page.evaluate(() => Object.assign(window, { routesObjectMarker: 1 }));
    expect(await page.evaluate(clientAddedLate)).toBeUndefined();

    writeFileSync(ADDED, ADDED_SOURCE);
    await expect.poll(() => page.evaluate(clientAddedLate)).toBe("/routes-object/added-late");

    rmSync(ADDED);
    await expect.poll(() => page.evaluate(clientAddedLate)).toBeUndefined();

    expect(await page.evaluate(() => Reflect.get(window, "routesObjectMarker"))).toBe(1);
  });
});
