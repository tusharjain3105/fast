import type { AnyFlow } from "./types";

// Runs are pinned to the flow code they started with (PRD-149 task 4 bundles each
// flow file and hashes it). Until a provider is installed every run records this.
export const UNVERSIONED = "unversioned";

let provider: ((flow: AnyFlow) => string) | null = null;

/** The version a new run of `flow` records. The one place run creation reads it from. */
export function currentVersion(flow: AnyFlow): string {
  return provider?.(flow) ?? UNVERSIONED;
}

export function _setVersionProvider(next: ((flow: AnyFlow) => string) | null): void {
  provider = next;
}
