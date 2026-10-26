import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "My App",
  // Wraps every page title. Remove it to show page titles as they are.
  titleTemplate: "%s | My App",
  // The document language, for screen readers and search engines.
  lang: "en",
  // Server functions here take arguments without schemas yet; PRD-145 task 5 adds them
  // and removes this line.
  validation: "optional",
  // Static files served at the site root.
  publicDir: "public",
  // Security headers and a strict Content-Security-Policy are on by default.
  // To load a script from another origin, list it here (additive, typed):
  // security: {
  //   csp: { scriptSrc: ["https://cdn.example.com"] },
  // },
});
