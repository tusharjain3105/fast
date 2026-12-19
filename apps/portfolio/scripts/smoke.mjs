import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:4189";
const get = (path) => fetch(new URL(path, base));
const catalogSource = await readFile(
  new URL("../routes/docs/_catalog.ts", import.meta.url),
  "utf8",
);
const groups = JSON.parse(
  catalogSource
    .slice(catalogSource.indexOf("= ") + 2)
    .trim()
    .replace(/;$/, ""),
);
const routes = ["/", "/docs", ...groups.flatMap((group) => group.pages.map((page) => page.href))];
assert.equal(routes.length, 60);
assert.equal(new Set(routes).size, routes.length);
const bodies = new Map();
for (const path of routes) {
  const r = await get(path);
  assert.equal(r.status, 200, path);
  assert.match(r.headers.get("content-type"), /text\/html/, path);
  const html = await r.text();
  assert.match(html, /data-fast-hydrate|outlet-0-start/, path);
  bodies.set(path, html);
}
const misses = [];
for (const [from, html] of bodies) {
  for (const [, href] of html.matchAll(/<a\s+[^>]*?\bhref="([^"]*)"/g)) {
    if (!href.startsWith("#") && !href.startsWith("/docs")) continue;
    const url = new URL(href, base + from);
    const to = url.pathname.replace(/\/$/, "") || "/";
    if (!bodies.has(to)) misses.push([from, href]);
    if (url.hash && !bodies.get(to)?.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`)) {
      misses.push([from, href, "missing fragment"]);
    }
  }
}
assert.deepEqual(misses, []);
assert.deepEqual(await (await get("/healthz")).json(), { status: "ok" });
assert.equal((await get("/not-a-portfolio-route")).status, 404);
assert.match(bodies.get("/"), /compare-matrix/);
assert.match(bodies.get("/"), /class="fast-mark"/);
assert.doesNotMatch(bodies.get("/"), /Run request|Interactive simulation/);
assert.match(bodies.get("/docs"), /58.*topics/);
console.log("60 live routes, all included docs links/fragments, and health/404 checks passed.");

if (process.env.PORTFOLIO_NO_BROWSER !== "1") {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base);
    await page.getByRole("heading", { name: "Build the app, not the stack." }).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await page.getByRole("link", { name: "Docs", exact: true }).click();
    await page.getByRole("heading", { name: "Documentation" }).waitFor();
    await page.getByRole("searchbox", { name: "Filter topics" }).fill("not-a-feature-123");
    await page.getByText("No topics match. Try a shorter search.").waitFor();
    await page.getByRole("searchbox", { name: "Filter topics" }).fill("durable flows");
    await page.getByRole("link", { name: "Flows", exact: true }).waitFor();
    assert.equal(
      await page.getByRole("link", { name: "Authentication and sessions", exact: true }).count(),
      0,
    );
    await page.getByRole("link", { name: "Flows", exact: true }).click();
    await page.getByRole("heading", { name: "Flows", exact: true }).waitFor();
    assert.match(page.url(), /\/docs\/server\/flows$/);
    assert.deepEqual(errors, []);
    console.log(
      "Mobile Chromium: no page overflow; native hydrated docs search and docs navigation passed.",
    );
  } finally {
    await browser.close();
  }
}
