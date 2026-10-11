// PRD-46 criterion 6 — the registry must not ship.
//
// h.ts and state.ts import it unconditionally and its gate is a runtime flag,
// which no bundler can fold away, so without this the whole module reached every
// production client chunk. Confirmed by grepping a real app's build (riffline, since removed): __fastId
// and __fastSig were both present, minified.

import { describe, expect, it } from "bun:test";

import { HMR_REGISTRY_STUB, isHmrRegistryModule } from "../src/hmr-stub";

describe("isHmrRegistryModule", () => {
  it("matches the core registry module", () => {
    expect(isHmrRegistryModule("/repo/packages/core/src/hmr/registry.ts")).toBe(true);
  });

  it("does not match a project file that happens to be named registry", () => {
    expect(isHmrRegistryModule("/repo/apps/x/lib/registry.ts")).toBe(false);
    expect(isHmrRegistryModule("/repo/packages/core/src/hmr/swap.ts")).toBe(false);
  });
});

describe("the stub", () => {
  it("exports every name the core modules import", () => {
    // A missing export is a build failure, not a runtime one, so it would be
    // loud. Listing them keeps the stub honest as the registry grows.
    for (const name of [
      "withInstance",
      "recordSignal",
      "releaseInstance",
      "componentId",
      "componentSignature",
      "hmrRegistry",
      "getInstances",
      "adoptInstance",
      "forgetInstance",
      "buildInstance",
    ]) {
      expect(HMR_REGISTRY_STUB).toContain(`export function ${name}`);
    }
  });

  it("keeps withInstance transparent, so components still render", () => {
    const module = new Function(
      `${HMR_REGISTRY_STUB.replace(/export /g, "")}; return { withInstance, componentSignature };`,
    )() as {
      withInstance: (id: string, run: () => string) => string;
      componentSignature: () => null;
    };
    expect(module.withInstance("m#A", () => "rendered")).toBe("rendered");
    expect(module.componentSignature()).toBeNull();
  });

  it("records nothing", () => {
    const module = new Function(
      `${HMR_REGISTRY_STUB.replace(/export /g, "")}; return { getInstances, hmrRegistry };`,
    )() as { getInstances: () => unknown[]; hmrRegistry: () => undefined };
    expect(module.getInstances()).toEqual([]);
    expect(module.hmrRegistry()).toBeUndefined();
  });
});
