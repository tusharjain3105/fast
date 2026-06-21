import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Register happy-dom once; Bun runs all test files in one process.
if (typeof document === "undefined") GlobalRegistrator.register();

export interface MockCall {
  url: string;
  method: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- request bodies are handler-defined
  body: any;
}

export interface MockResponse {
  status?: number;
  body?: unknown;
}

/**
 * Replaces globalThis.fetch with a stub that records calls and returns the
 * response produced by `responder`. Returns the recorded call list.
 */
export function installFetchMock(responder: (call: MockCall) => MockResponse): MockCall[] {
  const calls: MockCall[] = [];
  // oxlint-disable-next-line typescript/no-explicit-any -- minimal fetch stub
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const method = (init?.method as string) ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    const call: MockCall = { url, method, body };
    calls.push(call);
    const { status = 200, body: resBody = {} } = responder(call);
    return new Response(JSON.stringify(resBody), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

/** Flushes microtasks so awaited fetch/form work settles before assertions. */
export async function flush(times = 3): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

/** Types a value into an input and fires the input event the components listen for. */
export function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
