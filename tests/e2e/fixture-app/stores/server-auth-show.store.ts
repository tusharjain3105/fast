// PRD-118: apps/sample's auth store. The layout writes `mode` during its render;
// the server ignores the write (PRD-117), so the server renders the layout's
// <Show> false and the browser renders it true.
import { compute, store } from "@fast/core";

type Preset = { heading: string };

const presets: Record<"login" | "signup", Preset> = {
  login: { heading: "Log in to your account" },
  signup: { heading: "Create a new account" },
};

export const authStore = store({ mode: null as "login" | "signup" | null });

export const authPreset = compute(() => (authStore.mode === null ? null : presets[authStore.mode]));
