import { defineConfig } from "@fast/core/config";

export default defineConfig({
  title: "rail-connect",
  titleTemplate: "%s | rail-connect",
  lang: "en-IN",
  // Applied to <html> before first paint in every render mode (PRD-144).
  preferences: {
    theme: {
      values: ["light", "dark"],
      default: "system",
      system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
    },
    density: { values: ["comfortable", "compact"], default: "comfortable" },
  },
});
