import { compute, state, store, url } from "@fast/core";

export const storeModuleId = Math.random().toString(36).slice(2, 8);
export const shared = store({ mode: "unset", loaderMode: "unset" });
export const pathCompute = compute(() => url.pathname);
export const loaderHits = state(0);
export const seen: string[] = [];
