import { flowError } from "./errors";
import type { AnyFlow } from "./types";

// Name, then version: today one current definition per name. Pinned versions (task 4)
// add entries beside `current` without changing how a name is claimed.
interface RegistryEntry {
  readonly site: string | null;
  current: AnyFlow;
  readonly versions: Map<string, AnyFlow>;
}

const flows = new Map<string, RegistryEntry>();

function sameSite(a: string | null, b: string | null): boolean {
  return Object.is(a, b);
}

/**
 * Claims `flow.name`. The same file defining it again replaces it (a dev server
 * re-imports modules); another file using the name is a definition error.
 */
export function registerFlow(flow: AnyFlow): void {
  const site = flow._compiled.site;
  const existing = flows.get(flow.name);
  if (existing === undefined) {
    flows.set(flow.name, { site, current: flow, versions: new Map() });
    return;
  }
  if (!sameSite(existing.site, site)) {
    throw flowError(
      "FLOW_DEFINITION",
      flow.name,
      `flow "${flow.name}" is already defined in ${existing.site ?? "another module"}; flow names must be unique`,
    );
  }
  existing.current = flow;
}

/** The current definition for a name, or a pinned one when `version` is given and known. */
export function lookupFlow(name: string, version?: string): AnyFlow | null {
  const entry = flows.get(name);
  if (entry === undefined) return null;
  if (version === undefined) return entry.current;
  return entry.versions.get(version) ?? null;
}

export function listFlows(): AnyFlow[] {
  return [...flows.values()].map((entry) => entry.current);
}

export function _resetFlowRegistry(): void {
  flows.clear();
}
