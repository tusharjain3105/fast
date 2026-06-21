// Side-effecting devtools bootstrap. The dev server imports this module FIRST in the
// page boot script (before any page module) so the graph collector is installed before
// the app's module-level and component signals are created. Gated on the
// __FAST_DEVTOOLS__ flag the dev server injects only when Studio is enabled.

import { startReactivityBridge } from "./devtools/bridge";

declare global {
  interface Window {
    __FAST_DEVTOOLS__?: boolean;
  }
}

if (typeof window !== "undefined" && window.__FAST_DEVTOOLS__) {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  startReactivityBridge(`${protocol}://${location.host}/__studio/reactivity`);
}
