// PRD-114: the reported pattern, a state() and a compute() over it that is null
// until a mode is picked, read from a layout with ?. and tested with !!.
import { compute, state, store } from "@fast/core";

type Preset = { heading: string; footer: { text: string; link: { label: string; href: string } } };

const loginPreset: Preset = {
  heading: "Log in to your account",
  footer: { text: "No account?", link: { label: "Sign up", href: "/signup" } },
};

const signupPreset: Preset = {
  heading: "Create a new account",
  footer: { text: "Have an account?", link: { label: "Log in", href: "/login" } },
};

export const authMode = state<null | "login" | "signup">(null);

export const authPreset = compute(() =>
  authMode.value === "login" ? loginPreset : authMode.value === "signup" ? signupPreset : null,
);

export const profile = store<{ user: { name: string } | null }>({ user: null });

export default authMode;
