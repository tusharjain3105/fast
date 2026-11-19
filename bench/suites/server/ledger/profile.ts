// The ledger's profile pass: a build from the ledger's scratch root under Bun's sampling
// profiler, driven on one route, with every function whose self time is at least the
// threshold in microseconds per request. JS only: Bun's native HTTP work is not sampled,
// which is what the CPU-per-request numbers are for.
//
//   bun bench/suites/server/ledger/profile.ts <scratch build root> <bare|batteries> <route path>
//     [--post] [--requests 200000] [--threshold 0.3]
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { SESSION_COOKIE } from "../apps/shared/batteries";
import { ECHO_BODY } from "../apps/shared/page";
import type { AppKind } from "./ablations";
import { APP_DIRS } from "./scratch";

export interface HotFunction {
  name: string;
  location: string;
  selfSeconds: number;
}

/** `2.78s`, `384.8ms` or `56us` as seconds. */
export function parseDuration(text: string): number {
  const match = /^([\d.]+)\s*(s|ms|us|µs)$/.exec(text.trim());
  if (match === null) throw new Error(`Not a duration: ${JSON.stringify(text)}`);
  const value = Number(match[1]);
  const unit = match[2];
  if (unit === "s") return value;
  if (unit === "ms") return value / 1e3;
  return value / 1e6;
}

/** The "Hot Functions (Self Time)" table of a `--cpu-prof-md` profile. */
export function hotFunctions(markdown: string): HotFunction[] {
  const start = markdown.indexOf("## Hot Functions (Self Time)");
  if (start === -1) return [];
  const end = markdown.indexOf("\n## ", start + 1);
  const section = markdown.slice(start, end === -1 ? undefined : end);
  const out: HotFunction[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    // | Self% | Self | Total% | Total | Function | Location |
    if (cells.length < 8 || !/^[\d.]+%$/.test(cells[1] ?? "")) continue;
    out.push({
      name: (cells[5] ?? "").replaceAll("`", ""),
      location: (cells[6] ?? "").replaceAll("`", ""),
      selfSeconds: parseDuration(cells[2] ?? ""),
    });
  }
  return out;
}

/** Functions at or above `threshold` microseconds of self time per request, largest first. */
export function perRequest(
  hot: readonly HotFunction[],
  requests: number,
  threshold: number,
): { name: string; location: string; micros: number }[] {
  return hot
    .map((each) => ({
      name: each.name,
      location: each.location,
      micros: (each.selfSeconds * 1e6) / requests,
    }))
    .filter((each) => each.micros >= threshold)
    .sort((a, b) => b.micros - a.micros);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      post: { type: "boolean", default: false },
      requests: { type: "string", default: "200000" },
      threshold: { type: "string", default: "0.3" },
      port: { type: "string", default: "42990" },
    },
  });
  const [root, app, path] = positionals as [string, AppKind, string];
  const requests = Number(values.requests);
  const dir = mkdtempSync(join(tmpdir(), "fast-ledger-prof-"));
  const port = Number(values.port);
  const child = Bun.spawn(
    [
      process.execPath,
      join(root, "packages/cli/src/index.ts"),
      "start",
      ".",
      "--port",
      String(port),
    ],
    {
      // From the app's directory, so `fast start` serves in this process instead of a child.
      cwd: join(root, APP_DIRS[app]),
      env: {
        ...process.env,
        NODE_ENV: "production",
        BUN_OPTIONS: `--cpu-prof-md --cpu-prof-dir=${dir} --cpu-prof-interval=100 --preload=${join(import.meta.dir, "exit-on-signal.ts")}`,
      },
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${port}/plaintext`);
      break;
    } catch {
      await Bun.sleep(100);
    }
  }
  const args = ["oha", "--no-tui", "-n", String(requests), "-c", "50", "--disable-compression"];
  if (app === "batteries") args.push("-H", `cookie: ${SESSION_COOKIE}`);
  if (values.post)
    args.push("-m", "POST", "-T", "application/json", "-d", JSON.stringify(ECHO_BODY));
  args.push(`http://127.0.0.1:${port}${path}`);
  Bun.spawnSync(args, { stdout: "ignore" });
  child.kill("SIGINT");
  await child.exited;
  await Bun.sleep(500);
  // The server's profile is the largest: the launcher's holds only its startup.
  const file = readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort((a, b) => statSync(join(dir, b)).size - statSync(join(dir, a)).size)[0];
  if (file === undefined) throw new Error(`No profile written to ${dir}`);
  const rows = perRequest(
    hotFunctions(readFileSync(join(dir, file), "utf8")),
    requests,
    Number(values.threshold),
  );
  for (const row of rows) {
    console.log(`${row.micros.toFixed(2).padStart(6)} us  ${row.name}  ${row.location}`);
  }
  console.log(`profile: ${join(dir, file)}`);
}

if (import.meta.main) await main();
