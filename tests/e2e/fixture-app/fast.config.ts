// PRD-144: preferences for tests/e2e/preferences.spec.ts. Every fixture page carries the
// head script, as every page of an app that declares preferences does.
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  preferences: {
    theme: {
      values: ["light", "dark"],
      default: "system",
      system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
    },
    fontScale: {
      type: "number",
      min: 0.8,
      max: 1.6,
      step: 0.05,
      default: 1,
      target: { cssVar: "--font-scale" },
    },
    accent: { type: "string", pattern: /#[0-9a-f]{6}/, default: "#336699", target: "data-accent" },
    density: {
      values: ["comfortable", "compact"],
      default: "comfortable",
      target: { class: "density-" },
      apply: (value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px"),
    },
  },
});
