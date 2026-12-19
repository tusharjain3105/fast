import { defineConfig } from "@fast/core/config";

export default defineConfig({
  title: "FAST: Build the app, not the stack",
  titleTemplate: "%s | FAST",
  lang: "en",
  seo: {
    description:
      "FAST is a Bun and TypeScript full-stack framework with routing, data, auth, and durable workflows.",
  },
  server: { health: "/healthz" },
});
