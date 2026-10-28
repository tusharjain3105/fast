import { defineConfig } from "@fast/core/config";

import { NAME } from "./data/brand";

export default defineConfig({
  title: `${NAME}: only the changed node updates`,
  lang: "en",
  // Light unless the visitor chose dark; Fast applies it before the first paint (PRD-144).
  preferences: { theme: { values: ["light", "dark"], default: "light" } },
});
