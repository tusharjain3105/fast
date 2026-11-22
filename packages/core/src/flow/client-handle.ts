// The browser's stand-in for a `.flow.ts` module (PRD-150). The client build replaces
// each flow export with flowClient(name), so a page links without the engine, and its
// use() returns a reactive handle over what the server rendered: hydration adopts the
// real step, and events go to the endpoint (handle.ts).

import { _fastDataScript } from "../dom/trusted-html";
import { _readBootState, _readHydrationValue } from "../reactivity/env";
import { _browserFlowHandle, type FlowHandle, type FlowScreen } from "./handle";
import { type FlowPage, flowPayloadKey } from "./payload-key";

/** The script a PPR response carries its holes' flow payloads in; holes ship no other state. */
export const FLOW_STATE_SCRIPT_ID = "fast-flow-state";

let holeState: Record<string, unknown> | null = null;

function parseHoleState(): Record<string, unknown> | null {
  const text = _fastDataScript(FLOW_STATE_SCRIPT_ID)?.textContent;
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readHoleState(key: string): unknown {
  if (typeof document === "undefined") return undefined;
  const parsed = holeState ?? parseHoleState();
  if (!parsed) return undefined;
  holeState = parsed;
  return Object.hasOwn(parsed, key) ? parsed[key] : undefined;
}

export interface ClientFlow {
  readonly name: string;
  use(key?: object): FlowHandle;
}

/**
 * The client handle for the flow named `name`. `screens` are the states' `screen`
 * components, which the client build imports where the flow file imported them.
 */
export function flowClient(
  name: string,
  screens: Readonly<Record<string, FlowScreen>> = {},
): ClientFlow {
  return {
    name,
    use(key) {
      const entry = flowPayloadKey(name, key);
      const payload = _readHydrationValue(entry) ?? _readBootState(entry) ?? readHoleState(entry);
      if (typeof payload !== "object" || Object.is(payload, null)) {
        throw new Error(
          `flow "${name}": this page rendered without the server's state for use(). A page that ` +
            `uses a flow is rendered by the server; Fast does that for a page that imports the ` +
            `.flow file itself. When a component imports it instead, add ` +
            `export const navigation = "server" to the page.`,
        );
      }
      return _browserFlowHandle(
        name,
        entry,
        payload as FlowPage,
        !Object.is(key, undefined),
        screens,
      );
    },
  };
}

/** A non-flow export of a `.flow.ts` module: server-only, so any use throws. */
export function flowServerOnly(moduleName: string, exportName: string): unknown {
  const refuse = (): never => {
    throw new Error(
      `"${exportName}" comes from ${moduleName}, a flow module, which stays on the server. ` +
        `Only its flows reach the browser.`,
    );
  };
  return new Proxy(refuse, {
    get(_target, property) {
      if (Object.is(property, "then")) return undefined;
      if (Object.is(property, Symbol.toPrimitive) || Object.is(property, "toString")) {
        return () => `[server-only ${exportName} from ${moduleName}]`;
      }
      return refuse();
    },
    apply: refuse,
    construct: refuse,
  });
}

/** Test seam: the hole script is parsed once per page. */
export function _resetFlowHoleState(): void {
  holeState = null;
}
