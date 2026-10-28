import { flowError } from "./errors";
import type { AnyEffect, AnyFlow } from "./types";
import { currentVersion } from "./version";

// Name, then version: one current (latest) definition per name, plus the pinned
// versions this process has loaded from their stored code.
interface RegistryEntry {
  readonly site: string | null;
  current: AnyFlow;
  readonly versions: Map<string, AnyFlow>;
  // Versions whose code is gone or never stored, so a run on one is not looked up again.
  readonly missing: Set<string>;
}

const flows = new Map<string, RegistryEntry>();

/** Loads a pinned version's definition from its stored code; null when there is none. */
export type VersionLoader = (flow: string, version: string) => Promise<AnyFlow | null>;

let loader: VersionLoader | null = null;
// While a pinned module is imported, its flow() calls land here instead of the registry.
let capture: AnyFlow[] | null = null;
let captureChain: Promise<unknown> = Promise.resolve();

function sameSite(a: string | null, b: string | null): boolean {
  return Object.is(a, b);
}

/**
 * Claims `flow.name`. The same file defining it again replaces it (a dev server
 * re-imports modules); another file using the name is a definition error.
 */
export function registerFlow(flow: AnyFlow): void {
  if (capture !== null) {
    capture.push(flow);
    return;
  }
  const site = flow._compiled.site;
  const existing = flows.get(flow.name);
  if (existing === undefined) {
    flows.set(flow.name, { site, current: flow, versions: new Map(), missing: new Set() });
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

/**
 * Runs `load` (an import of a pinned version's module) with flow() calls captured
 * rather than registered, so old code never replaces the latest definitions. One
 * capture at a time: imports are queued.
 *
 * The window is the whole import, and it is process-wide: a flow() call made anywhere
 * while it is open is captured, not registered. flow() runs when a flow file is first
 * evaluated, which happens at startup and on a `fast dev` reload, both before pinned
 * code is loaded (dev loads none), so in practice only the pinned module's own calls
 * land here. A pinned bundle's imports are all bundled in or are Fast itself, so its
 * evaluation defines no flow outside the bundle.
 */
export function captureFlows(load: () => Promise<unknown>): Promise<AnyFlow[]> {
  const next = captureChain.then(async () => {
    const captured: AnyFlow[] = [];
    capture = captured;
    try {
      await load();
    } finally {
      capture = null;
    }
    return captured;
  });
  captureChain = next.catch(() => undefined);
  return next;
}

/** The current definition for a name, or a pinned one when `version` is given and loaded. */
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
  loader = null;
}

/** Installs how pinned versions are loaded (the CLI does on `fast start`); null turns pinning off. */
export function _setVersionLoader(next: VersionLoader | null): void {
  loader = next;
  for (const entry of flows.values()) {
    entry.versions.clear();
    entry.missing.clear();
  }
}

/** Adds a loaded pinned definition; the loader's results go through here. */
export function registerPinned(name: string, version: string, flow: AnyFlow): void {
  flows.get(name)?.versions.set(version, flow);
}

/**
 * The definition a stored run executes: the latest when the run is on it, when the
 * flow says `pin: false` or when no loader is installed; else its pinned version,
 * loaded once per process and cached. A version with no stored code runs the latest.
 */
export async function loadRunFlow(name: string, version: string): Promise<AnyFlow | null> {
  const entry = flows.get(name);
  if (entry === undefined) return null;
  const current = entry.current;
  if (loader === null || !current._compiled.pin) return current;
  const pinned = entry.versions.get(version);
  if (pinned !== undefined) return pinned;
  if (entry.missing.has(version) || Object.is(currentVersion(current), version)) return current;
  const loaded = await loader(name, version);
  if (loaded === null) {
    entry.missing.add(version);
    return current;
  }
  entry.versions.set(version, loaded);
  return loaded;
}

/** The function behind a queued effect, by the flow, version and name its row records. */
export async function loadEffect(
  flowName: string,
  version: string,
  name: string,
): Promise<AnyEffect | null> {
  const effects = (await loadRunFlow(flowName, version))?._compiled.effects;
  if (effects === undefined || !Object.hasOwn(effects, name)) return null;
  return effects[name] ?? null;
}

/**
 * Where an engine and its runner find flow definitions. The process registry by
 * default; testFlow passes its own so a test reaches the definitions it was given.
 */
export interface FlowResolver {
  /** The latest definition for a name. */
  lookup(name: string): AnyFlow | null;
  /** Every flow whose timers and effects this runner may claim. */
  list(): AnyFlow[];
  /** The definition a stored run steps with (its pinned version, or the latest). */
  loadRun(name: string, version: string): Promise<AnyFlow | null>;
  /** The function behind a queued effect. */
  loadEffect(flow: string, version: string, name: string): Promise<AnyEffect | null>;
}

export const registryFlows: FlowResolver = {
  lookup: (name) => lookupFlow(name),
  list: listFlows,
  loadRun: loadRunFlow,
  loadEffect,
};
