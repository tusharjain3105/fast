import { test } from "@playwright/test";

const WEBSITE = [
  "/", "/blog", "/compare", "/docs", "/examples",
  "/examples/control-flow", "/examples/counter", "/examples/fine-grained",
  "/examples/form", "/examples/independent-signals", "/examples/peek",
  "/examples/search", "/examples/todo", "/sse", "/ws",
];
const BLOG = ["/", "/login", "/new", "/drafts"];

async function probe(page: any, base: string, path: string) {
  const errs: string[] = [];
  const failed: string[] = [];
  const onConsole = (m: any) => { if (m.type() === "error") errs.push(m.text().slice(0, 160)); };
  const onPageErr = (e: any) => errs.push("PAGEERROR: " + String(e.message).slice(0, 160));
  const onFail = (r: any) => failed.push(`${r.failure()?.errorText} ${r.url().replace(base, "")}`.slice(0, 120));
  page.on("console", onConsole); page.on("pageerror", onPageErr); page.on("requestfailed", onFail);

  let status = 0;
  try {
    const resp = await page.goto(base + path, { waitUntil: "networkidle", timeout: 20000 });
    status = resp?.status() ?? 0;
  } catch (e) { errs.push("NAV: " + String((e as Error).message).slice(0, 120)); }

  // Did the client runtime actually boot?
  const booted = await page.evaluate(() => !!document.querySelector("[data-fast-ev]")).catch(() => false);
  const text = await page.locator("body").innerText().catch(() => "");
  page.off("console", onConsole); page.off("pageerror", onPageErr); page.off("requestfailed", onFail);

  const flags: string[] = [];
  if (status !== 200) flags.push(`HTTP ${status}`);
  if (!booted) flags.push("no [data-fast-ev] (runtime may not have booted)");
  if (text.trim().length < 40) flags.push(`thin body (${text.trim().length} chars)`);
  if (/error|not found|undefined|\[object Object\]|NaN/i.test(text.slice(0, 600))) {
    const m = text.slice(0, 600).match(/.{0,50}(error|not found|undefined|\[object Object\]|NaN).{0,50}/i);
    flags.push("suspicious text: " + (m?.[0] ?? "").replace(/\n/g, " ").trim());
  }
  return { path, status, errs: [...new Set(errs)], failed: [...new Set(failed)], flags };
}

test("website crawl", async ({ page }) => {
  for (const p of WEBSITE) {
    const r = await probe(page, "http://localhost:3005", p);
    const bad = r.errs.length || r.failed.length || r.flags.length;
    console.log(`${bad ? "FAIL" : "ok  "} ${r.path}  [${r.status}]`);
    r.flags.forEach((f) => console.log(`      flag: ${f}`));
    r.errs.forEach((e) => console.log(`      err : ${e}`));
    r.failed.forEach((f) => console.log(`      req : ${f}`));
  }
});

test("blog crawl", async ({ page }) => {
  for (const p of BLOG) {
    const r = await probe(page, "http://localhost:3006", p);
    const bad = r.errs.length || r.failed.length || r.flags.length;
    console.log(`${bad ? "FAIL" : "ok  "} ${r.path}  [${r.status}]`);
    r.flags.forEach((f) => console.log(`      flag: ${f}`));
    r.errs.forEach((e) => console.log(`      err : ${e}`));
    r.failed.forEach((f) => console.log(`      req : ${f}`));
  }
});
