import { readFileSync } from "node:fs";

// happy-dom stands in for the browser: the suite runs in-process under Bun, so the
// update and hydration numbers include happy-dom's DOM cost as well as Fast's.

// happy-dom replaces every global its window has. These stay Bun's: the timer the
// scenarios read, and the fetch and Request that cold start and renderToString use.
const KEEP_NATIVE = [
  "performance",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "queueMicrotask",
  "fetch",
  "Request",
  "Response",
  "Headers",
  "FormData",
  "Blob",
  "File",
  "URL",
  "URLSearchParams",
  "AbortController",
  "AbortSignal",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "TextEncoder",
  "TextDecoder",
  "WebSocket",
  "crypto",
  "structuredClone",
  "atob",
  "btoa",
  "console",
];

interface Registrator {
  GlobalRegistrator: { register: () => void };
}

// A variable specifier keeps tsc from resolving happy-dom, so the root check (which
// reaches this file through the harness registry) passes without bench/node_modules.
const REGISTRATOR = "@happy-dom/global-registrator";

export async function ensureDom(): Promise<void> {
  if (typeof globalThis.document !== "undefined") return;
  let registrator: Registrator;
  try {
    registrator = (await import(REGISTRATOR)) as Registrator;
  } catch {
    throw new Error(
      "the self suite needs happy-dom, a bench dependency: run `bun install` in bench/ first",
    );
  }
  const natives = KEEP_NATIVE.map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  registrator.GlobalRegistrator.register();
  for (const [key, descriptor] of natives) {
    if (descriptor !== undefined) Object.defineProperty(globalThis, key, descriptor);
  }
}

/**
 * Recorded in every result's environment. The runner warns on each scenario whose
 * baseline ran on another version, so a happy-dom bump is not read as a Fast change.
 */
export function happyDomVersion(): string {
  const manifest = Bun.resolveSync("happy-dom/package.json", import.meta.dir);
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}
