// PRD-112: app state shared across modules, as apps hold it. The default export
// mirrors the pattern `bind:value={globalStore.search}` was reported against.
import { form, state, store } from "@fast/core";

const globalStore = store({ search: "" });

export default globalStore;

export const nickname = state("");

export const signup = form({ fields: { terms: { value: false } } });
