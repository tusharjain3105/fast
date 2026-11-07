// Whether there is an app for Studio to supervise yet. Read from the disk on every call, with
// no imports of the app's code, so it works on an empty folder and a broken config alike.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { DEFAULT_ROUTES_DIR } from "../routes-dir";

/** no-app: no package.json. no-routes: no routes folder, which `fast dev` needs to start. */
export type AppState = "no-app" | "no-routes" | "ready";

export interface AppStatus {
  state: AppState;
  root: string;
  name: string | null;
  /** Project-relative routes folder. */
  routesDir: string;
  routeFiles: number;
}

/** A string-literal `routesDir` in fast.config.ts; anything computed falls back to routes/. */
export function readRoutesDirName(root: string): string {
  const configPath = join(root, "fast.config.ts");
  if (!existsSync(configPath)) return DEFAULT_ROUTES_DIR;
  const literal = /\broutesDir:\s*["']([^"'\n]+)["']/.exec(readFileSync(configPath, "utf8"))?.[1];
  if (literal === undefined) return DEFAULT_ROUTES_DIR;
  const name = relative(root, resolve(root, literal)).split(sep).join("/");
  return name === "" || name.startsWith("..") || isAbsolute(name) ? DEFAULT_ROUTES_DIR : name;
}

function countRouteFiles(dir: string): number {
  let count = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith(".d.ts")) continue;
    if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) count += 1;
  }
  return count;
}

function readName(root: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
    return typeof pkg.name === "string" ? pkg.name : null;
  } catch {
    return null;
  }
}

export function readAppStatus(root: string): AppStatus {
  const routesDir = readRoutesDirName(root);
  if (!existsSync(join(root, "package.json"))) {
    return { state: "no-app", root, name: null, routesDir, routeFiles: 0 };
  }
  const name = readName(root);
  const dir = join(root, routesDir);
  if (!existsSync(dir)) return { state: "no-routes", root, name, routesDir, routeFiles: 0 };
  return { state: "ready", root, name, routesDir, routeFiles: countRouteFiles(dir) };
}
