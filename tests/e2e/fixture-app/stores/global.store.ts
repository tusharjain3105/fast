// PRD-112: app state shared across modules, as apps hold it. The default export
// mirrors the pattern `bind:value={globalStore.search}` was reported against.
import { compute, form, state, store } from "@fast/core";

const globalStore = store({ search: "" });

export default globalStore;

export const nickname = state("");

export const shout = compute(() => nickname.value.toUpperCase());

export const signup = form({ fields: { terms: { value: false } } });

// Not reactive: reading it from JSX must still render it.
export const title = { text: "Shared store" };

// PRD-113: a plain array a component receives as itself, so it can call .map.
export const catalog = { tags: ["alpha", "beta", "gamma"] };
