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

export async function ensureDom(): Promise<void> {
  if (typeof globalThis.document !== "undefined") return;
  let registrator: typeof import("@happy-dom/global-registrator");
  try {
    registrator = await import("@happy-dom/global-registrator");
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
