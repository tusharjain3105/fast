import { store } from "@fast/core";

// Module-level singleton — shared across every component that imports this file.
export const themeStore = store({ dark: true });
