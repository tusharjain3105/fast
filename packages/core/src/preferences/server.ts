// PRD-144: preference(name) on the server. It answers from the request's cookie, per
// request, and with the default in a cache fill or outside a request. Installed by the
// server (fast dev, fast start, fast build), so a browser bundle never imports it.

import { serverStorage } from "../server/context";
import { _noteRenderRead } from "../ssr/read-probe";
import { isTrackedFill } from "../ssr/tracked-fill";
import { _setServerPreference, _undeclaredPreference, type Preference } from "./preference";
import { type PreferenceSpec, type PreferenceValue, validPreference } from "./spec";

const specs = new Map<string, PreferenceSpec>();

/** The server's copy of the declared preferences, set once from fast.config.ts. */
export function _setPreferenceSpecs(list: readonly PreferenceSpec[]): void {
  specs.clear();
  for (const spec of list) specs.set(spec.name, spec);
  _setServerPreference(serverPreference);
}

// ---------------------------------------------------------------------------
// Server: the request's cookie, or the default
// ---------------------------------------------------------------------------

function serverChoice(spec: PreferenceSpec): PreferenceValue {
  // PRD-160: the visitor's choice, so a page reading one is not resolved static. Only a
  // strict tracked render listens; a cache fill still renders the default below.
  _noteRenderRead("request", `preference "${spec.name}"`);
  const context = serverStorage.getStore();
  // A cache fill is served to every visitor: it renders the default, and the head script
  // applies each visitor's own choice. Checked first, so the fill records no cookie read.
  if (context === undefined || isTrackedFill(context)) return spec.default;
  return validPreference(spec, context.cookies.get(spec.cookie)) ?? spec.default;
}

function serverPreference(name: string): Preference<PreferenceValue> {
  const spec = specs.get(name);
  if (spec === undefined) throw _undeclaredPreference(name);
  return {
    get value(): PreferenceValue {
      return serverChoice(spec);
    },
    get applied(): PreferenceValue {
      const choice = serverChoice(spec);
      // No media query on the server: "system" renders as the query not matching.
      return Object.is(choice, "system") && spec.system !== undefined ? spec.system.else : choice;
    },
    set value(_next: PreferenceValue) {
      throw new Error(
        `preference(${JSON.stringify(name)}): a preference is written in the browser, where the visitor chooses it.`,
      );
    },
    peek: () => serverChoice(spec),
    subscribe: () => () => {},
  };
}
