// Production stand-in for the HMR instance registry (PRD-46).
//
// h.ts and state.ts import the registry unconditionally, and the runtime flag
// that disables it is not something a bundler can fold away, so the whole module
// shipped to production: inert, but present in every client chunk.
//
// The build replaces it with these no-ops, which the minifier then removes
// entirely because nothing they do is observable.

export const HMR_REGISTRY_STUB = `
export function withInstance(_id, run) { return run(); }
export function recordSignal() {}
export function releaseInstance() {}
export function componentId() { return undefined; }
export function componentSignature() { return null; }
export function hmrRegistry() { return undefined; }
export function getInstances() { return []; }
export function adoptInstance() {}
export function adoptInstanceAt() {}
export function forgetInstance() {}
export function buildInstance(_id, _sig, run) {
  const result = run();
  return { instance: { id: "", signature: null, signals: [], nodes: [], props: {} }, result };
}
export function _setHmrEnabled() {}
export function _resetHmrRegistry() {}
`;

/** True for the core module the stub replaces. */
export function isHmrRegistryModule(path: string): boolean {
  return /[/\\]hmr[/\\]registry\.ts$/.test(path);
}
