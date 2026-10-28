// PRD-68 round 3: a route handler proven constant is called once at startup,
// and its Response is handed to Bun's router as a static route.

import { readFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  contextReads,
  isConstantHandler,
  type ModuleResolver,
  type ModuleSource,
} from "../../compiler/src/constant-handler";
import { apiResponse, isThenable } from "./dispatch-plan";

/** `server.constantRoutes` in fast.config.ts: on unless set to false. */
export function readConstantRoutes(server: unknown): boolean {
  if (server === null || typeof server !== "object") return true;
  const value = (server as { constantRoutes?: unknown }).constantRoutes;
  if (value === undefined) return true;
  if (typeof value !== "boolean") {
    throw new Error(
      `fast.config.ts server.constantRoutes must be true or false, not ${String(value)}.`,
    );
  }
  return value;
}

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;

function readSource(filename: string): ModuleSource | null {
  if (!SOURCE_FILE.test(filename)) return null;
  try {
    return { filename, source: readFileSync(filename, "utf8") };
  } catch {
    return null;
  }
}

// Resolved as Bun resolved the import when it loaded the module, so the file
// read is the file that runs.
const resolveFromDisk: ModuleResolver = (specifier, fromFile) => {
  try {
    return readSource(Bun.resolveSync(specifier, dirname(fromFile)));
  } catch {
    return null;
  }
};

/** Whether the `method` export of the route module at `file` (absolute) is constant. */
export function isConstantRouteSource(file: string, method: string): boolean {
  const module = readSource(file);
  return module !== null && isConstantHandler(module, method, resolveFromDisk);
}

// Context keys a plain object carries; url and query need the lazy accessors.
const PLAIN_CONTEXT_KEYS = new Set(["request", "params", "body", "locals"]);

/**
 * Whether the `method` export of the route module at `file` (absolute) is proven
 * to read only keys a plain context carries (PRD-68 round 4).
 */
export function readsPlainContext(file: string, method: string): boolean {
  const module = readSource(file);
  const reads = module === null ? null : contextReads(module, method);
  return reads !== null && [...reads].every((key) => PLAIN_CONTEXT_KEYS.has(key));
}

/**
 * The Response a constant handler answers, built by calling it once, exactly as
 * the dynamic path would. Null when the call throws or does not settle at once,
 * which leaves the route on the general path to report it per request.
 */
export function prebuildResponse(call: () => unknown): Response | null {
  let result: unknown;
  try {
    result = call();
  } catch {
    return null;
  }
  if (isThenable(result)) return null;
  let response: Response;
  try {
    response = apiResponse(result);
  } catch {
    return null;
  }
  // A body something already read cannot be served again.
  return response.bodyUsed ? null : response;
}
