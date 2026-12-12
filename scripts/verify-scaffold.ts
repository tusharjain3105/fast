// bun run verify:scaffold [--mode repo|release|all] [--only <combo>] [--keep] [--docker]
//
// End to end check that create-fast produces working apps. For each option
// combination it scaffolds, installs, type-checks, lints, checks .env.example,
// migrates and seeds, then drives the app in a real browser under `fast dev` and again under
// `fast build` + `fast start`.
//
//   repo     scaffold inside apps/, on workspace:* deps (the checkout)
//   release  scaffold in a temp dir outside the repo, installing tarballs packed
//            from the checkout into a temp FAST_HOME. ~/.fast is never touched.
//
// Each app with deployment files has its CI workflow linted by actionlint (ACTIONLINT names the
// binary). Skipped with a notice only when it is not installed; one that is installed but does
// not run fails the check.
//
// --docker (PRD-130): for each release-mode app with deployment files, also build its image with
// the command its Dockerfile documents, run it, wait for the health check, fetch / and /healthz,
// and stop it. Opt-in because it pulls the Bun image and takes minutes; without Docker it is
// skipped with a notice. Every image, container and volume it makes is removed.
//
// Exits 1 if anything fails. Used by the /sync-create-fast skill.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { chromium, type Page } from "@playwright/test";

import { bundleStarters } from "../packages/create-fast/starters";

const REPO = resolve(import.meta.dir, "..");
const CREATE_FAST = join(REPO, "packages", "create-fast", "index.ts");

interface Combo {
  name: string;
  tailwind: boolean;
  db: boolean;
  auth: boolean;
  /** PRD-127: the "Set up SEO?" answer; a starter carries its own seo block. */
  seo: boolean;
  /** PRD-130: the "Add deployment files (Dockerfile, CI)?" answer. */
  deploy: boolean;
  starter?: string;
}

const COMBOS: Combo[] = [
  { name: "plain", tailwind: false, db: false, auth: false, seo: false, deploy: true },
  { name: "plain-full", tailwind: false, db: true, auth: true, seo: true, deploy: true },
  { name: "tailwind", tailwind: true, db: false, auth: false, seo: true, deploy: false },
  { name: "tailwind-full", tailwind: true, db: true, auth: true, seo: false, deploy: true },
  {
    name: "blog",
    tailwind: true,
    db: true,
    auth: false,
    seo: true,
    deploy: true,
    starter: "blog",
  },
];

const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "all" },
    only: { type: "string" },
    keep: { type: "boolean", default: false },
    docker: { type: "boolean", default: false },
  },
});
const modes = values.mode === "all" ? ["repo", "release"] : [values.mode ?? "repo"];
const combos = COMBOS.filter((combo) => values.only === undefined || combo.name === values.only);

interface Step {
  app: string;
  step: string;
  ok: boolean;
  detail: string;
}
const results: Step[] = [];

async function sh(
  cmd: string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(cmd, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

function record(app: string, step: string, ok: boolean, detail = ""): boolean {
  results.push({ app, step, ok, detail });
  console.log(`${ok ? "  ok  " : "  FAIL"} ${app} ${step}${detail === "" ? "" : `: ${detail}`}`);
  return ok;
}

async function expectCommand(
  app: string,
  step: string,
  cmd: string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<boolean> {
  const result = await sh(cmd, cwd, env);
  const errors = result.output.split("\n").filter((line) => line.includes("error TS"));
  const ok = result.code === 0 && errors.length === 0;
  return record(
    app,
    step,
    ok,
    ok ? "" : (errors[0] ?? result.output.trim().split("\n").at(-1) ?? ""),
  );
}

/** Pack the checkout's packages into a throwaway FAST_HOME as the current version's release. */
async function packRelease(home: string): Promise<void> {
  const version = (
    JSON.parse(readFileSync(join(REPO, "packages", "create-fast", "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  const releaseDir = join(home, "releases", version);
  mkdirSync(releaseDir, { recursive: true });
  const tarballs: Record<string, string> = {};
  const bundle = join(REPO, "packages", "create-fast", "starters");
  await bundleStarters(join(REPO, "apps", "starters"), bundle);
  try {
    for (const dir of readdirSync(join(REPO, "packages"))) {
      const manifestPath = join(REPO, "packages", dir, "package.json");
      if (!existsSync(manifestPath)) continue;
      const name = (JSON.parse(readFileSync(manifestPath, "utf8")) as { name: string }).name;
      const packed = await sh(
        ["bun", "pm", "pack", "--destination", releaseDir],
        join(REPO, "packages", dir),
      );
      if (packed.code !== 0) throw new Error(`packing ${dir} failed: ${packed.output}`);
      tarballs[name] = join(
        releaseDir,
        `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`,
      );
    }
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
  const release = JSON.stringify({ version, tarballs }, null, 2);
  writeFileSync(join(releaseDir, "release.json"), release);
  writeFileSync(join(home, "releases", "latest.json"), release);
}

async function waitForServer(url: string): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      // not up yet
    }
    await Bun.sleep(250);
  }
  return false;
}

async function browserFlow(app: string, label: string, base: string, combo: Combo): Promise<void> {
  let browser: Awaited<ReturnType<typeof chromium.launch>>;
  try {
    browser = await chromium.launch();
  } catch (error) {
    record(
      app,
      `${label} browser`,
      false,
      error instanceof Error ? error.message.split("\n")[0] : "",
    );
    return;
  }
  const page: Page = await browser.newPage();
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  const step = (name: string): string => `${label} ${name}`;

  try {
    if (combo.starter === "blog") {
      await page.goto(`${base}/`);
      await page.waitForTimeout(800);
      const links = page.getByTestId("article-link");
      record(app, step("home lists seeded articles"), (await links.count()) > 0);
      await links.first().click();
      await page.waitForTimeout(800);
      const title = (await page.getByTestId("article-title").textContent()) ?? "";
      record(
        app,
        step("article opens"),
        page.url().includes("/articles/") && title.trim() !== "",
        page.url(),
      );
      // Under fast start no mail transport is set, so the seeded password alone signs in
      // (the login flow offers no code path without mail).
      if (label === "start") {
        await page.goto(`${base}/login`);
        await page.getByTestId("login-email").fill("demo@fast.dev");
        await page.getByTestId("login-continue").click();
        await page.getByTestId("login-password").fill("password123");
        await page.getByTestId("login-signin").click();
        const user = page.getByTestId("nav-user");
        await user
          .filter({ hasText: "demo@fast.dev" })
          .waitFor({ timeout: 10_000 })
          .catch(() => {});
        record(
          app,
          step("login signs in with the seeded password"),
          ((await user.textContent()) ?? "") === "demo@fast.dev" &&
            new URL(page.url()).pathname === "/",
          `${page.url()} ${(await user.textContent()) ?? ""}`,
        );
      }
      record(app, step("no console errors"), errors.length === 0, errors[0] ?? "");
      return;
    }

    await page.goto(`${base}/`);
    await page.waitForTimeout(800);
    const counter = page.getByRole("button", { name: /Count/ });
    await counter.click();
    record(app, step("counter"), ((await counter.textContent()) ?? "").includes("1"));
    await page.locator("input").first().fill("Verifier");
    record(app, step("two-way binding"), (await page.getByText("Hello, Verifier!").count()) > 0);

    const nav = await page
      .locator("nav a")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    record(
      app,
      step("nav links"),
      nav.includes("/todos") === combo.db && nav.includes("/admin") === combo.auth,
      nav.join(" "),
    );

    if (combo.db) {
      await page.click('a[href="/todos"]');
      await page.waitForTimeout(1200);
      const seeded = await page.locator("li").allTextContents();
      record(
        app,
        step("todos load"),
        seeded.some((t) => t.includes("Try Fast Studio")),
      );
      const draft = page.locator('input[placeholder="What needs doing?"]');
      await draft.fill("Verify the scaffold");
      await page.locator('form button[type="submit"]').click();
      await page.waitForTimeout(800);
      record(
        app,
        step("todo add"),
        (await page.locator("li").allTextContents()).some((t) =>
          t.includes("Verify the scaffold"),
        ) && (await draft.inputValue()) === "",
      );
      const box = page.locator('li input[type="checkbox"]').first();
      const before = await box.isChecked();
      await box.click();
      await page.waitForTimeout(800);
      await page.reload();
      await page.waitForTimeout(1200);
      record(
        app,
        step("todo toggle persists"),
        (await page.locator('li input[type="checkbox"]').first().isChecked()) !== before,
      );
      await page.locator('form button[type="submit"]').click();
      await page.waitForTimeout(400);
      record(
        app,
        step("empty todo refused"),
        (await page.getByText("A todo needs a title.").count()) > 0,
      );
    }

    if (combo.auth) {
      await page.goto(`${base}/admin`);
      record(app, step("admin redirects anonymous"), page.url().endsWith("/login"));
      const email = `starter-${crypto.randomUUID()}@example.test`;
      const password = crypto.randomUUID();
      await page.getByRole("link", { name: "Create an account" }).click();
      await page.getByLabel("Name", { exact: true }).fill("Starter");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByLabel("Confirm password").fill(password);
      await page.getByRole("button", { name: "Sign up" }).click();
      await page.waitForURL("**/admin");
      record(app, step("signup reaches admin"), true);
      await page.getByRole("button", { name: /Log out/ }).click();
      await page.waitForURL(base + "/");
      await page.goto(base + "/admin");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL("**/admin");
      record(app, step("login reaches admin"), true);
      await page.getByRole("button", { name: /Log out/ }).click();
      await page.waitForURL(base + "/");
      await page.goto(`${base}/admin`);
      record(app, step("logout guards again"), page.url().endsWith("/login"));
    }

    record(app, step("no console errors"), errors.length === 0, errors[0] ?? "");
  } catch (error) {
    record(
      app,
      step("browser flow"),
      false,
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    await browser.close();
  }
}

async function serveAndCheck(
  app: string,
  label: string,
  appDir: string,
  args: string[],
  port: number,
  combo: Combo,
  env: Record<string, string>,
): Promise<void> {
  const server = Bun.spawn(
    ["bun", join(appDir, "node_modules", ".bin", "fast"), ...args, "--port", String(port)],
    {
      cwd: appDir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        ...env,
        ...(combo.auth
          ? { SESSION_SECRET: crypto.randomUUID(), BETTER_AUTH_URL: `http://localhost:${port}` }
          : {}),
      },
    },
  );
  try {
    const base = `http://localhost:${port}`;
    if (!record(app, `${label} server up`, await waitForServer(`${base}/`))) return;
    // The templates ship public/ (PRD-106); a starter is copied whole and has its own.
    if (combo.starter === undefined) {
      const favicon = await fetch(`${base}/favicon.ico`).catch(() => null);
      const head = favicon === null ? [] : [...new Uint8Array(await favicon.arrayBuffer())];
      record(
        app,
        `${label} serves favicon.ico`,
        favicon?.status === 200 && head.slice(0, 4).join() === "0,0,1,0",
        String(favicon?.status ?? "no response"),
      );
    }
    // PRD-77, launch gate 2: with no configuration the app serves a strict CSP and the full
    // header set; HSTS only from fast start.
    const headers = (await fetch(`${base}/`).catch(() => null))?.headers;
    const csp = headers?.get("content-security-policy") ?? "";
    const missing = [
      ["strict CSP", csp.includes("'strict-dynamic'") && csp.includes("object-src 'none'")],
      ["nosniff", headers?.get("x-content-type-options") === "nosniff"],
      ["Referrer-Policy", headers?.get("referrer-policy") === "strict-origin-when-cross-origin"],
      ["Permissions-Policy", (headers?.get("permissions-policy") ?? "").includes("camera=()")],
      ["COOP", headers?.get("cross-origin-opener-policy") === "same-origin"],
      ["CORP", headers?.get("cross-origin-resource-policy") === "same-origin"],
      ["HSTS", headers?.has("strict-transport-security") === (label === "start")],
    ]
      .filter(([, ok]) => !ok)
      .map(([name]) => name);
    record(app, `${label} security headers`, missing.length === 0, missing.join(", "));
    // PRD-131: the UI option's home page renders its Lucide icon as inline SVG.
    if (combo.starter === undefined && combo.tailwind) {
      const home = await (await fetch(`${base}/`)).text().catch(() => "");
      record(
        app,
        `${label} renders the Lucide icon inline`,
        /<svg [^>]*viewBox="0 0 24 24"[^>]*aria-hidden="true"/.test(home),
      );
    }
    await checkSeo(app, label, base, combo);
    await checkManifest(app, label, base, combo);
    await browserFlow(app, label, base, combo);
  } finally {
    server.kill();
    await server.exited;
  }
}

/**
 * PRD-127: with "Set up SEO?" answered yes the app serves the head tags, a sitemap and a
 * robots.txt naming it; answered no, it serves the template's robots.txt and no sitemap.
 */
async function checkSeo(app: string, label: string, base: string, combo: Combo): Promise<void> {
  const text = async (path: string): Promise<{ status: number; body: string }> => {
    const res = await fetch(`${base}${path}`).catch(() => null);
    return { status: res?.status ?? 0, body: res === null ? "" : await res.text() };
  };
  const home = await text("/");
  const robots = await text("/robots.txt");
  const sitemap = await text("/sitemap.xml");
  if (!combo.seo) {
    record(
      app,
      `${label} no SEO tags or sitemap`,
      !home.body.includes('<meta name="description"') &&
        sitemap.status === 404 &&
        robots.status === 200 &&
        !robots.body.includes("Sitemap:"),
      `sitemap ${sitemap.status}`,
    );
    return;
  }
  if (combo.starter !== undefined) {
    // A starter sets no server.origin: tags without canonical URLs, and no sitemap yet.
    record(
      app,
      `${label} serves the SEO head tags`,
      /<meta name="description" content="[^"]+">/.test(home.body) &&
        home.body.includes('<meta property="og:title"') &&
        robots.status === 200 &&
        sitemap.status === 404,
      `sitemap ${sitemap.status}, robots ${robots.status}`,
    );
    return;
  }
  const origin = "https://example.com";
  record(
    app,
    `${label} serves the SEO head tags`,
    /<meta name="description" content="[^"]+">/.test(home.body) &&
      home.body.includes(`<link rel="canonical" href="${origin}/">`) &&
      home.body.includes(`<meta property="og:image" content="${origin}/og.png">`),
  );
  record(
    app,
    `${label} serves sitemap.xml and robots.txt`,
    sitemap.status === 200 &&
      sitemap.body.includes(`<loc>${origin}/</loc>`) &&
      // The auth option's admin page exports sitemap = false.
      !sitemap.body.includes("/admin</loc>") &&
      robots.status === 200 &&
      robots.body.includes(`Sitemap: ${origin}/sitemap.xml`),
    `sitemap ${sitemap.status}, robots ${robots.status}`,
  );
  const og = await fetch(`${base}/og.png`).catch(() => null);
  record(app, `${label} serves the placeholder og.png`, og?.status === 200);
}

const ICON_TYPES: Record<string, string> = { svg: "image/svg+xml", png: "image/png" };

/**
 * PRD-128: every combination serves a manifest named for the app, each icon it lists and the
 * Apple touch icon, with the manifest, theme color and icon tags in the page.
 */
async function checkManifest(
  app: string,
  label: string,
  base: string,
  combo: Combo,
): Promise<void> {
  const res = await fetch(`${base}/manifest.webmanifest`).catch(() => null);
  let manifest: {
    name?: string;
    start_url?: string;
    display?: string;
    icons?: { src: string; sizes: string; type: string }[];
  } = {};
  try {
    manifest = JSON.parse((await res?.text()) ?? "") as typeof manifest;
  } catch {
    // Reported below.
  }
  const name = combo.starter === undefined ? `verify-${combo.name}` : "Blog";
  const icons = manifest.icons ?? [];
  record(
    app,
    `${label} serves manifest.webmanifest`,
    res?.status === 200 &&
      (res.headers.get("content-type") ?? "").startsWith("application/manifest+json") &&
      manifest.name === name &&
      manifest.start_url === "/" &&
      manifest.display === "standalone" &&
      ["any", "192x192", "512x512"].every((size) => icons.some((icon) => icon.sizes === size)),
    `${res?.status ?? "no response"} ${JSON.stringify(manifest).slice(0, 80)}`,
  );
  const bad: string[] = [];
  for (const src of [...icons.map((icon) => icon.src), "/apple-touch-icon.png"]) {
    const icon = await fetch(`${base}${src}`).catch(() => null);
    const type = ICON_TYPES[src.split(".").at(-1) ?? ""] ?? "";
    if (icon?.status !== 200 || !(icon.headers.get("content-type") ?? "").startsWith(type)) {
      bad.push(`${src} ${icon?.status ?? "no response"}`);
    }
  }
  record(app, `${label} serves every icon`, bad.length === 0, bad.join(", "));
  const home = await (await fetch(`${base}/`)).text().catch(() => "");
  const tags = [
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<meta name="theme-color" content="#0f172a">',
    '<link rel="icon" href="/icon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  ].filter((tag) => !home.includes(tag));
  record(app, `${label} carries the manifest and icon tags`, tags.length === 0, tags.join(", "));
}

/**
 * PRD-126: the app ships a defineConfig fast.config.ts that the type check covers, and that
 * `fast config` loads with the expected title. A copy with a misspelt key must fail tsc,
 * which proves the file is typed rather than merely present.
 */
async function checkConfig(
  app: string,
  appDir: string,
  fast: string,
  title: string,
  env: Record<string, string>,
): Promise<void> {
  const configPath = join(appDir, "fast.config.ts");
  const source = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  record(
    app,
    "fast.config.ts uses defineConfig",
    source.includes('import { defineConfig } from "@fast/core/config";'),
  );
  // PRD-145: the scaffold builds under the default validation: "required", never an opt-out.
  record(
    app,
    "fast.config.ts keeps validation required",
    !/^\s*validation\s*:/m.test(source),
    source.match(/^\s*validation\s*:.*$/m)?.[0]?.trim() ?? "",
  );
  const listed = await sh(
    ["bun", "x", "tsc", "--noEmit", "-p", ".", "--listFilesOnly"],
    appDir,
    env,
  );
  record(app, "type-check covers fast.config.ts", listed.output.includes("/fast.config.ts"));

  // PRD-77: the scaffold's commented security example, uncommented, type-checks.
  if (source.includes("// security: {")) {
    const securityProbe = join(appDir, "config-security-probe.ts");
    writeFileSync(securityProbe, source.replace(/^(\s*)\/\/ (security: \{|  .*|\},)$/gm, "$1$2"));
    try {
      // Judged on the probe's own lines: other files can lack types until fast dev writes them.
      const typed = await sh(["bun", "x", "tsc", "--noEmit", "-p", "."], appDir, env);
      const errors = typed.output.split("\n").filter((l) => l.includes("config-security-probe.ts"));
      record(app, "the security example type-checks", errors.length === 0, errors[0] ?? "");
    } finally {
      rmSync(securityProbe, { force: true });
    }
  }

  const probe = join(appDir, "config-typo-probe.ts");
  writeFileSync(
    probe,
    'import { defineConfig } from "@fast/core/config";\n\nexport default defineConfig({ publicdir: "public" });\n',
  );
  try {
    const typo = await sh(["bun", "x", "tsc", "--noEmit", "-p", "."], appDir, env);
    record(
      app,
      "type-check refuses a misspelt config key",
      typo.code !== 0 && typo.output.includes("publicdir"),
      typo.code === 0 ? "tsc passed" : "",
    );
  } finally {
    rmSync(probe, { force: true });
  }

  const resolved = await sh(["bun", fast, "config", "--json"], appDir, env);
  let parsed: { title?: unknown; lang?: unknown } = {};
  try {
    // stderr shares the output; the object is everything between the outer braces.
    const json = resolved.output.slice(
      resolved.output.indexOf("{"),
      resolved.output.lastIndexOf("}") + 1,
    );
    parsed = JSON.parse(json) as typeof parsed;
  } catch {
    // Reported below with the output.
  }
  record(
    app,
    "fast config resolves the title and lang",
    resolved.code === 0 && parsed.title === title && parsed.lang === "en",
    resolved.code === 0
      ? JSON.stringify({ title: parsed.title, lang: parsed.lang })
      : resolved.output.trim(),
  );
}

async function verify(mode: string, combo: Combo, port: number, home: string): Promise<void> {
  const app = `${mode}/${combo.name}`;
  const parent = mode === "repo" ? join(REPO, "apps") : mkdtempSync(join(tmpdir(), "fast-verify-"));
  const name = `verify-${combo.name}`;
  const appDir = join(parent, name);
  const env = { FAST_HOME: home };
  rmSync(appDir, { recursive: true, force: true });

  const flags =
    combo.starter !== undefined
      ? ["--template", combo.starter, "--no-git", "--no-install"]
      : [
          combo.tailwind ? "--tailwind" : "--no-tailwind",
          combo.db ? "--db" : "--no-db",
          combo.auth ? "--auth" : "--no-auth",
          combo.seo ? "--seo" : "--no-seo",
          "--no-git",
          "--no-install",
        ];
  flags.push(combo.deploy ? "--deploy" : "--no-deploy");
  try {
    if (!(await expectCommand(app, "scaffold", ["bun", CREATE_FAST, name, ...flags], parent, env)))
      return;
    const installDir = mode === "repo" ? REPO : appDir;
    if (!(await expectCommand(app, "install", ["bun", "install"], installDir, env))) return;
    // PRD-88: what create-fast runs after its own install, so a fresh app type-checks before
    // any dev or build run has generated .fast/.
    await expectCommand(app, "types", ["bun", "run", "types"], appDir, env);
    await expectCommand(
      app,
      "type-check before dev or build",
      ["bun", "x", "tsc", "--noEmit", "-p", "."],
      appDir,
      env,
    );
    await expectCommand(app, "lint", ["bun", "x", "oxlint"], appDir, env);
    await expectCommand(app, "format", ["bun", "run", "format"], appDir, env);
    const fast = join(appDir, "node_modules", ".bin", "fast");
    await checkConfig(app, appDir, fast, combo.starter === undefined ? name : "Blog", env);
    // PRD-129: every scaffold ships env.ts, and its .env.example is what env.ts writes.
    await expectCommand(
      app,
      "env example up to date",
      ["bun", fast, "env", "example", "--check"],
      appDir,
      env,
    );
    if (combo.db) {
      await expectCommand(app, "db:migrate", ["bun", fast, "db:migrate"], appDir, env);
      await expectCommand(app, "db:seed", ["bun", fast, "db:seed"], appDir, env);
      await checkAddColumn(app, combo, appDir, fast, env);
    }
    await serveAndCheck(app, "dev", appDir, ["dev"], port, combo, env);
    // Again after `fast dev`, which rewrites .fast/ from the routes it served.
    await expectCommand(app, "type-check", ["bun", "x", "tsc", "--noEmit", "-p", "."], appDir, env);
    const built = await sh(["bun", fast, "build"], appDir, env);
    record(
      app,
      "build",
      built.code === 0,
      built.code === 0 ? "" : (built.output.trim().split("\n").at(-1) ?? ""),
    );
    if (built.code === 0) checkRouteTable(app, combo, built.output);
    // PRD-127: the scaffold's placeholders are named until the developer replaces them.
    if (combo.seo && combo.starter === undefined) {
      record(
        app,
        "build warns about the SEO placeholders",
        built.output.includes("server.origin is still the placeholder") &&
          built.output.includes('seo.description still starts with "TODO"'),
      );
    }
    if (built.code === 0) {
      // `fast start` runs in production, where the blog template requires a real secret.
      const startEnv = {
        ...env,
        SESSION_SECRET: "verify-scaffold-session-secret-0123456789abcdef",
      };
      await serveAndCheck(app, "start", appDir, ["start"], port + 1, combo, startEnv);
    }
    await checkDeploy(app, mode, appDir, combo, home);
  } finally {
    if (!values.keep) {
      rmSync(mode === "repo" ? appDir : parent, { recursive: true, force: true });
    } else {
      console.log(`  kept ${appDir}`);
    }
  }
}

// PRD-54 FR4: the add-a-column steps the README and docs give, run as a developer would.
// The column goes in after `after`, a line every app of that kind has in db/index.ts.
const ADD_COLUMN = {
  template: {
    table: "todos",
    after: "title: column.text().notNull(),",
    insert: '{ title: "Verify the walkthrough", dueDate: "2027-04-15" }',
  },
  blog: {
    table: "articles",
    after: "body: column.text().notNull(),",
    insert:
      '{ slug: "verify-walkthrough", title: "Verify", body: "b", status: "draft", author: "A", ' +
      'likes: 0, createdAt: new Date(), dueDate: "2027-04-15" }',
  },
};

async function checkAddColumn(
  app: string,
  combo: Combo,
  appDir: string,
  fast: string,
  env: Record<string, string>,
): Promise<void> {
  const spec = combo.starter === "blog" ? ADD_COLUMN.blog : ADD_COLUMN.template;
  const step = (name: string): string => `add a column: ${name}`;
  const indexPath = join(appDir, "db", "index.ts");
  const source = readFileSync(indexPath, "utf8");
  const lines = source.split("\n");
  const at = lines.findIndex((line) => line.trim() === spec.after);
  if (!record(app, step(`db/index.ts declares ${spec.table}`), at !== -1)) return;
  const indent = /^\s*/.exec(lines[at] ?? "")?.[0] ?? "";
  lines.splice(at + 1, 0, `${indent}dueDate: column.text(),`);
  writeFileSync(indexPath, lines.join("\n"));

  const migrationsDir = join(appDir, "db", "migrations");
  const highest = Math.max(
    0,
    ...readdirSync(migrationsDir).map((file) => Number(/^(\d+)_/.exec(file)?.[1] ?? 0)),
  );
  const stem = `${String(highest + 1).padStart(4, "0")}_add-due-date`;
  const created = await sh(["bun", fast, "db:new", "add-due-date"], appDir, env);
  const upPath = join(migrationsDir, `${stem}.sql`);
  const downPath = join(migrationsDir, `${stem}.down.sql`);
  const madePair =
    created.code === 0 &&
    created.output.includes(`db/migrations/${stem}.sql`) &&
    created.output.includes(`db/migrations/${stem}.down.sql`) &&
    existsSync(upPath) &&
    existsSync(downPath);
  if (!record(app, step(`db:new creates ${stem}`), madePair, madePair ? "" : created.output.trim()))
    return;

  writeFileSync(
    upPath,
    `${readFileSync(upPath, "utf8")}ALTER TABLE ${spec.table} ADD COLUMN dueDate TEXT;\n`,
  );
  writeFileSync(
    downPath,
    `${readFileSync(downPath, "utf8")}ALTER TABLE ${spec.table} DROP COLUMN dueDate;\n`,
  );
  const migrated = await sh(["bun", fast, "db:migrate"], appDir, env);
  const applied =
    migrated.code === 0 &&
    migrated.output.includes(`Applied: ${stem}.sql`) &&
    !migrated.output.includes("has changes the database does not");
  if (!record(app, step("db:migrate applies it"), applied, applied ? "" : migrated.output.trim()))
    return;

  const script =
    'import db from "./db/index.ts";' +
    `const row = db.${spec.table}.insert(${spec.insert});` +
    `console.log(JSON.stringify(db.${spec.table}.findOne({ id: row.id })?.dueDate));`;
  const readBack = await sh(["bun", "-e", script], appDir, env);
  const value = readBack.output.trim().split("\n").at(-1) ?? "";
  record(
    app,
    step("insert through the app's db and read it back"),
    readBack.code === 0 && value === '"2027-04-15"',
    readBack.code === 0 ? `read ${value}` : readBack.output.trim(),
  );
}

/** The modes `fast build`'s route table gives, by route. */
function routeModes(output: string): Map<string, string> {
  const modes = new Map<string, string>();
  for (const line of output.split("\n")) {
    const row = /^ {2}(\/\S*)\s+(static|ssr|isr|ppr)\s/.exec(line);
    if (row?.[1] !== undefined && row[2] !== undefined) modes.set(row[1], row[2]);
  }
  return modes;
}

/** PRD-160: the build prints a route table, and each scaffold's pages resolve as expected. */
function checkRouteTable(app: string, combo: Combo, output: string): void {
  const modes = routeModes(output);
  console.log(
    output
      .split("\n")
      .filter((line) => /^ {2}(Route\s|\/)/.test(line))
      .map((line) => `        ${line.trim()}`)
      .join("\n"),
  );
  record(app, "build prints the route table", modes.size > 0);
  // The templates' Home and About read nothing and load nothing; every other page
  // (login, admin, todos, the blog's) loads data. The blog starter's About is Markdown
  // under a layout that fetches only in onMount, so it is static; its other pages load data.
  const expectedStatic = new Set(combo.starter === undefined ? ["/", "/about"] : ["/about"]);
  const wrong = [...modes]
    .filter(([route, mode]) => (mode === "static") !== expectedStatic.has(route))
    .map(([route, mode]) => `${route} ${mode}`);
  const missing = [...expectedStatic].filter((route) => !modes.has(route));
  record(
    app,
    "pages resolve to their expected modes",
    modes.size > 0 && wrong.length === 0 && missing.length === 0,
    [...wrong, ...missing.map((route) => `${route} missing`)].join(", "),
  );
}

/** PRD-130: the deployment files are there exactly when asked for, and, with --docker, work. */
async function checkDeploy(
  app: string,
  mode: string,
  appDir: string,
  combo: Combo,
  home: string,
): Promise<void> {
  const files = ["Dockerfile", ".dockerignore", ".github/workflows/ci.yml"];
  const present = files.filter((file) => existsSync(join(appDir, file)));
  record(
    app,
    combo.deploy ? "deployment files written" : "no deployment files",
    present.length === (combo.deploy ? files.length : 0),
    present.join(", "),
  );
  if (!combo.deploy) return;
  await lintWorkflow(app, appDir);
  if (!values.docker) {
    dockerNotice("pass --docker to build and run the images");
    return;
  }
  // Inside the repo the app's @fast deps are workspace links, which no image can install.
  if (mode !== "release") return;
  if ((await sh(["docker", "info"], appDir)).code !== 0) {
    dockerNotice("Docker is not running");
    return;
  }
  await dockerContextCheck(app, appDir);
  await dockerCheck(app, appDir, combo, home);
}

// Files .dockerignore must keep out of the build context, nested as a real app would have them.
const PLANTED = [
  "sub/.env",
  "sub/.env.production",
  ".env.example",
  "sub/k.pem",
  "certs/tls.key",
  "db/app.db",
  "db/app.db-wal",
  "data/x.sqlite",
  "routes/.DS_Store",
  ".vscode/settings.json",
  "coverage/lcov.info",
];

/** What `docker build` is sent: an image that lists its context, built and removed. */
async function dockerContextCheck(app: string, appDir: string): Promise<void> {
  const planted = PLANTED.filter((rel) => !existsSync(join(appDir, rel)));
  for (const rel of planted) {
    mkdirSync(join(appDir, rel, ".."), { recursive: true });
    writeFileSync(join(appDir, rel), "planted by verify:scaffold\n");
  }
  const tag = `fast-verify-context-${crypto.randomUUID().slice(0, 8)}`;
  const dir = mkdtempSync(join(tmpdir(), "fast-verify-context-"));
  const dockerfile = join(dir, "Dockerfile");
  writeFileSync(
    dockerfile,
    `FROM oven/bun:${Bun.version}-slim\nCOPY . /ctx\nRUN find /ctx -type f | sed 's#^/ctx/#CTX #'\n`,
  );
  try {
    const built = await sh(
      ["docker", "build", "--progress=plain", "--no-cache", "-t", tag, "-f", dockerfile, "."],
      appDir,
    );
    const sent = new Set(
      built.output
        .split("\n")
        .map((line) => / CTX (.+)$/.exec(line)?.[1]?.trim())
        .filter((rel): rel is string => rel !== undefined),
    );
    const leaked = PLANTED.filter((rel) => sent.has(rel));
    record(
      app,
      "docker context leaves out nested secrets and databases",
      built.code === 0 && sent.has("routes/index.tsx") && leaked.length === 0,
      built.code === 0
        ? `${sent.size} files sent; leaked: ${leaked.join(", ") || "none"}`
        : (built.output.trim().split("\n").at(-1) ?? ""),
    );
  } finally {
    await sh(["docker", "rmi", "-f", tag], appDir);
    rmSync(dir, { recursive: true, force: true });
    for (const rel of planted) rmSync(join(appDir, rel), { force: true });
  }
}

const ACTIONLINT = process.env.ACTIONLINT ?? "actionlint";
// null until probed; then why it cannot run (a broken install fails every app), or "".
let actionlintProblem: string | null = null;
let actionlintAbsent = false;

async function lintWorkflow(app: string, appDir: string): Promise<void> {
  if (actionlintProblem === null) {
    actionlintAbsent = Bun.which(ACTIONLINT) === null && !existsSync(ACTIONLINT);
    if (actionlintAbsent) {
      console.log(`  note: ${ACTIONLINT} is not installed, workflows not linted`);
      actionlintProblem = "";
    } else {
      // Present but failing, such as a version manager shim with no version set.
      const probe = await sh([ACTIONLINT, "-version"], appDir);
      actionlintProblem = probe.code === 0 ? "" : (probe.output.trim().split("\n")[0] ?? "");
    }
  }
  if (actionlintAbsent) return;
  if (actionlintProblem !== "") {
    record(
      app,
      "actionlint runs",
      false,
      `${ACTIONLINT} is installed but fails: ${actionlintProblem}`,
    );
    return;
  }
  const linted = await sh([ACTIONLINT, join(".github", "workflows", "ci.yml")], appDir);
  record(app, "actionlint passes the CI workflow", linted.code === 0, linted.output.trim());
}

let dockerNoticeShown = false;
function dockerNotice(reason: string): void {
  if (dockerNoticeShown) return;
  dockerNoticeShown = true;
  console.log(`  note: Docker check skipped (${reason})`);
}

async function dockerCheck(app: string, appDir: string, combo: Combo, home: string): Promise<void> {
  const id = `fast-verify-${combo.name}-${crypto.randomUUID().slice(0, 8)}`;
  const image = id;
  const volume = `${id}-data`;
  const dockerfile = readFileSync(join(appDir, "Dockerfile"), "utf8");
  // The build command the Dockerfile documents, with this run's own tag.
  const documented = /^# Build: +(docker build .*)$/m.exec(dockerfile)?.[1] ?? "";
  const expectedContext = `--build-context fast-releases=${join(home, "releases")}`;
  record(
    app,
    "docker: Dockerfile names the releases context",
    documented.includes(expectedContext),
  );
  const buildArgs = documented
    .replace(/-t \S+/, `-t ${image}`)
    .split(" ")
    .filter((part) => part !== "");
  const runEnv =
    combo.starter === "blog"
      ? ["-e", "SESSION_SECRET=verify-scaffold-docker-secret-0123456789abcdef"]
      : [];
  const volumeArgs = combo.db ? ["-v", `${volume}:/app/data`] : [];
  try {
    const built = await sh(buildArgs, appDir);
    if (
      !record(
        app,
        "docker build",
        built.code === 0,
        built.code === 0 ? "" : built.output.trim().split("\n").slice(-5).join(" | "),
      )
    )
      return;
    const size = (
      await sh(["docker", "image", "inspect", "-f", "{{.Size}}", image], appDir)
    ).output.trim();
    record(app, "docker image size", true, `${(Number(size) / 1_000_000).toFixed(0)} MB`);
    if (combo.db) {
      const migrated = await sh(
        [
          "docker",
          "run",
          "--rm",
          ...volumeArgs,
          ...runEnv,
          image,
          "bun",
          "node_modules/.bin/fast",
          "db:migrate",
        ],
        appDir,
      );
      record(
        app,
        "docker db:migrate on the volume",
        migrated.code === 0,
        migrated.code === 0 ? "" : (migrated.output.trim().split("\n").at(-1) ?? ""),
      );
    }
    const ran = await sh(
      [
        "docker",
        "run",
        "-d",
        "--name",
        id,
        "-p",
        "127.0.0.1::3000",
        ...volumeArgs,
        ...runEnv,
        image,
      ],
      appDir,
    );
    if (!record(app, "docker run", ran.code === 0, ran.output.trim())) return;
    const user = (await sh(["docker", "exec", id, "id", "-u"], appDir)).output.trim();
    record(app, "docker runs as a non-root user", user !== "" && user !== "0", `uid ${user}`);
    let health = "";
    for (let i = 0; i < 90 && health !== "healthy" && health !== "unhealthy"; i++) {
      await Bun.sleep(1000);
      health = (
        await sh(["docker", "inspect", "-f", "{{.State.Health.Status}}", id], appDir)
      ).output.trim();
    }
    const logs =
      health === "healthy" ? "" : (await sh(["docker", "logs", "--tail", "5", id], appDir)).output;
    record(app, "docker health check reaches healthy", health === "healthy", `${health} ${logs}`);
    const port =
      (await sh(["docker", "port", id, "3000/tcp"], appDir)).output
        .trim()
        .split("\n")[0]
        ?.split(":")
        .at(-1) ?? "";
    const base = `http://127.0.0.1:${port}`;
    const page = await fetch(`${base}/`).catch(() => null);
    record(app, "docker serves /", page?.status === 200, String(page?.status ?? "no response"));
    if (combo.db && combo.starter === undefined) {
      const todos = await fetch(`${base}/todos`).catch(() => null);
      record(
        app,
        "docker serves /todos from the volume's database",
        todos?.status === 200,
        String(todos?.status ?? "no response"),
      );
    }
    const healthz = await fetch(`${base}/healthz`).catch(() => null);
    const body = healthz === null ? "" : await healthz.text();
    record(
      app,
      "docker serves /healthz",
      healthz?.status === 200 &&
        body === '{"status":"ok"}' &&
        healthz.headers.get("cache-control") === "no-store",
      `${healthz?.status ?? "no response"} ${body}`,
    );
    // docker stop sends SIGTERM and kills after 10s; 143 is the server exiting on the signal.
    const stopping = Date.now();
    await sh(["docker", "stop", id], appDir);
    const seconds = ((Date.now() - stopping) / 1000).toFixed(1);
    const exit = (
      await sh(["docker", "inspect", "-f", "{{.State.ExitCode}}", id], appDir)
    ).output.trim();
    record(
      app,
      "docker stop exits cleanly on SIGTERM",
      exit === "143" && Number(seconds) < 9,
      `exit ${exit} after ${seconds}s`,
    );
  } finally {
    await sh(["docker", "rm", "-f", id], appDir);
    await sh(["docker", "rmi", "-f", image], appDir);
    if (combo.db) await sh(["docker", "volume", "rm", "-f", volume], appDir);
  }
}

// Checked up front: Playwright deletes browser builds no installed version still
// needs, so another project upgrading it can remove ours between runs.
if (!existsSync(chromium.executablePath())) {
  console.error("Playwright's Chromium is not installed. Run: bunx playwright install chromium");
  process.exit(1);
}

const home = mkdtempSync(join(tmpdir(), "fast-verify-home-"));
try {
  if (modes.includes("release")) await packRelease(home);
  let port = 3700;
  for (const mode of modes) {
    console.log(`\n${mode} mode`);
    for (const combo of combos) {
      await verify(mode, combo, port, home);
      port += 2;
    }
  }
} finally {
  rmSync(home, { recursive: true, force: true });
  // Repo-mode apps joined the workspace; reinstalling drops them from bun.lock.
  if (modes.includes("repo") && !values.keep && existsSync(join(REPO, "bun.lock"))) {
    await sh(["bun", "install"], REPO);
  }
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  for (const f of failed)
    console.log(`  FAIL ${f.app} ${f.step}${f.detail === "" ? "" : `: ${f.detail}`}`);
  process.exit(1);
}
