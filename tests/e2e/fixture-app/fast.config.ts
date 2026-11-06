// The fixture's handlers and server functions predate PRD-145 and test other features
// through plain ctx.body, ctx.query and rpc(fn). Schemas required by default would stop
// its build; PRD-145's own e2e coverage adds schemas where it is the subject.
//
// PRD-150: fast start builds email links only on server.origin, so the built-app suite
// passes the port it serves on.
//
// PRD-144: preferences for tests/e2e/preferences.spec.ts. Every fixture page carries the
// head script, as every page of an app that declares preferences does.
//
// PRD-127: a seo block, so every page carries the description and Open Graph tags that
// tests/e2e/seo-tags.spec.ts follows through client navigation.
import { defineConfig } from "@fast/core/config";

const origin = process.env.FAST_E2E_ORIGIN;

export default defineConfig({
  validation: "optional",
  ...(origin ? { server: { origin } } : {}),
  seo: { description: "The Fast e2e fixture" },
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
      apply: (value, html) =>
        html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px"),
    },
  },
});
