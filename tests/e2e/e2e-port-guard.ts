import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { e2eReuse } from "./e2e-port";

const REPO_ROOT = resolve(__dirname, "..", "..");
const BUSY_EXIT_CODE = 10;

// Connect probe on both loopback families, the way a browser reaches "localhost".
// Runs in a child process because a config must decide synchronously, before
// Playwright starts the webServer.
const PROBE_SOURCE = `
const net = require("node:net");
const port = Number(process.argv[1]);
const hosts = ["127.0.0.1", "::1"];
let pending = hosts.length;
for (const host of hosts) {
  const socket = net.connect({ port, host });
  socket.setTimeout(1000, () => socket.destroy());
  socket.on("connect", () => process.exit(${BUSY_EXIT_CODE}));
  socket.on("error", () => { if (--pending === 0) process.exit(0); });
  socket.on("close", () => {});
}
`;

export function isPortBusy(port: number): boolean {
  const result = spawnSync(process.execPath, ["-e", PROBE_SOURCE, String(port)], {
    stdio: "ignore",
    timeout: 5000,
  });
  return result.status === BUSY_EXIT_CODE;
}

export function busyPortMessage(port: number, configName: string, checkoutPath: string): string {
  return (
    `e2e port ${port} is already in use, but ${configName} expects it free for checkout ` +
    `${checkoutPath} (stop that server, or set FAST_E2E_REUSE=1 to reuse it)`
  );
}

/**
 * Exit with one clear line when a config's port is taken, so a server from
 * another checkout is never mistaken for this one. No-op when reuse is on, in
 * Playwright workers (they reload the config) and for `--list`, which starts
 * no server.
 */
export function requireFreePort(port: number, configName: string): void {
  if (e2eReuse()) return;
  if (process.env.TEST_WORKER_INDEX !== undefined) return;
  if (process.argv.includes("--list")) return;
  if (!isPortBusy(port)) return;
  console.error(busyPortMessage(port, configName, REPO_ROOT));
  process.exit(1);
}
