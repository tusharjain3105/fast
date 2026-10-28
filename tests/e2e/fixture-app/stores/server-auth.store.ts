// The reported auth pages: each page writes a module-level store() during its
// render and the layout reads a compute() over it. On the server the write is
// ignored (PRD-117), so the server renders the initial value.
import { compute, store, url } from "@fast/core";

type Preset = { heading: string; switchLabel: string; switchHref: string };

const presets: Record<"login" | "signup", Preset> = {
  login: {
    heading: "Log in to your account",
    switchLabel: "Sign up",
    switchHref: "/server-auth/signup",
  },
  signup: {
    heading: "Create a new account",
    switchLabel: "Log in",
    switchHref: "/server-auth/login",
  },
};

export const authStore = store({ mode: null as "login" | "signup" | null });

export const authPreset = compute(() => (authStore.mode === null ? null : presets[authStore.mode]));

// The pattern the PRD-116 page recommended: a module-level compute() over url.
export const urlModeCompute = compute(() => (url.pathname.endsWith("/login") ? "login" : "signup"));

// A plain function over url: nothing is cached, so it is read fresh every time.
export function authModeFromUrl(): "login" | "signup" {
  return url.pathname.endsWith("/login") ? "login" : "signup";
}

export function presetFor(mode: "login" | "signup"): Preset {
  return presets[mode];
}
