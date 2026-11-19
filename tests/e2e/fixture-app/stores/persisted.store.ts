// PRD-140: persisted state for tests/e2e/persisted-state.spec.ts. A local count restored
// after hydration, a cookie theme the server renders, and a local store.
import { state, store } from "@fast/core";

export const visits = state(0, { persist: "e2e-visits" });

export const theme = state<"light" | "dark">("light", {
  persist: { key: "e2e-theme", storage: "cookie" },
});

export const draft = store({ title: "" }, { persist: "e2e-draft" });
