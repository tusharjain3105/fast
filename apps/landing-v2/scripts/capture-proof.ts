import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { chromium } from "@playwright/test";
// Captures the real screenshots the page shows as proof, from Fast running, never drawn:
//   public/proof/studio.jpg       Fast Studio at /__studio, serving this app under fast dev
//   public/proof/csp-overlay.jpg  the fast dev overlay on a page that breaks the strict CSP
// Usage, from apps/landing-v2: bun run proof
import { type Subprocess, spawn } from "bun";

const APP = resolve(import.meta.dir, "..");
const REPO = resolve(APP, "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const OUT = join(APP, "public", "proof");
const VIEWPORT = { width: 1200, height: 750 };

async function waitForPort(port: number): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`http://localhost:${port}/`);
      if (response.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(250);
  }
  throw new Error(`nothing answered on port ${port}`);
}

function startDev(dir: string, port: number): Subprocess {
  return spawn(["bun", CLI, "dev", ".", "--port", String(port)], {
    cwd: dir,
    stdout: "ignore",
    stderr: "ignore",
  });
}

// The same throwaway app the repo's csp-dev e2e uses: an inline script and an image from
// another origin, both blocked by the default policy.
function writeViolatingApp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "landing-v2-csp-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "csp-demo", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    "routes/index.tsx": [
      "export default function Home() {",
      "  return (",
      "    <main>",
      '      <script>{"window.injected = true"}</script>',
      '      <img src="https://tracker.example/pixel.png" alt="" />',
      "    </main>",
      "  );",
      "}",
      "",
    ].join("\n"),
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const servers: Subprocess[] = [];
let tempApp = "";

try {
  const studioPort = 3414;
  servers.push(startDev(APP, studioPort));
  await waitForPort(studioPort);
  const page = await browser.newPage({ viewport: VIEWPORT });
  // A few real requests, and a click in the demo, so Studio has something to show.
  for (let i = 0; i < 3; i++) await page.goto(`http://localhost:${studioPort}/`);
  await page.goto(`http://localhost:${studioPort}/__studio#/requests`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(OUT, "studio.jpg"), type: "jpeg", quality: 82 });

  tempApp = writeViolatingApp();
  const cspPort = 3415;
  servers.push(startDev(tempApp, cspPort));
  await waitForPort(cspPort);
  // Short: the overlay is a few lines, and the rest of the frame would be empty.
  const overlay = await browser.newPage({ viewport: { width: 900, height: 280 } });
  await overlay.goto(`http://localhost:${cspPort}/`);
  await overlay.locator("#fast-error-overlay").waitFor();
  await overlay.waitForTimeout(800);
  await overlay.screenshot({ path: join(OUT, "csp-overlay.jpg"), type: "jpeg", quality: 82 });
  console.log(`saved studio.jpg and csp-overlay.jpg to ${OUT}`);
} finally {
  await browser.close();
  for (const server of servers) server.kill();
  if (tempApp) rmSync(tempApp, { recursive: true, force: true });
}
