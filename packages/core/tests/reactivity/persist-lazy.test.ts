// PRD-140: persist code an app does not ship until a state asks for it. Without ./persist.ts
// installed, a persisted state starts from its initial value and gets the stored one when the
// code arrives; a write made meanwhile is kept and saved.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { _resetPersisted } from "../../src/reactivity/persist";
import { _setPersistRuntimeLoaded } from "../../src/reactivity/persist-hook";
import { state } from "../../src/reactivity/state";

function useStorage(seed: Record<string, string>): Map<string, string> {
  const data = new Map(Object.entries(seed));
  const storage = {
    getItem: (key: string): string | null => data.get(key) ?? null,
    setItem: (key: string, value: string): void => void data.set(key, value),
    removeItem: (key: string): void => void data.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  return data;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const stored = (value: unknown): string => JSON.stringify({ v: 1, data: value });

describe("persist: loaded on first use", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetPersisted();
    document.body.innerHTML = "";
    void _setPersistRuntimeLoaded(false);
  });
  afterEach(async () => {
    await _setPersistRuntimeLoaded(true);
    _resetPersisted();
    _setSSR(true);
  });

  it("starts from the initial value, then shows the stored one once the code arrives", async () => {
    useStorage({ "fast:lazy-a": stored(7) });
    const count = state(0, { persist: "lazy-a" });
    expect(count.value).toBe(0);
    await settle();
    expect(count.value).toBe(7);
  });

  it("keeps and saves a write made while the code was loading", async () => {
    const data = useStorage({ "fast:lazy-b": stored("old") });
    const word = state("", { persist: "lazy-b" });
    word.value = "new";
    await settle();
    await settle();
    expect(word.value).toBe("new");
    expect(data.get("fast:lazy-b")).toBe(stored("new"));
  });
});
