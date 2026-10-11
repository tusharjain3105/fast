// The slice of @fast/core the self suite measures. Scenarios take it as a value so
// a test fixture can hand in a deliberately regressed copy (FAST_BENCH_SELF_CORE).
import { _setSSR, batch, compute, h, renderToString, state } from "@fast/core";
import { hydrateApp } from "@fast/core/client";

export interface Core {
  batch: typeof batch;
  compute: typeof compute;
  h: typeof h;
  hydrateApp: typeof hydrateApp;
  renderToString: typeof renderToString;
  setSSR: typeof _setSSR;
  state: typeof state;
}

export const core: Core = { batch, compute, h, hydrateApp, renderToString, setSSR: _setSSR, state };
