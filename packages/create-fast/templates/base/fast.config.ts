import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "My App",
  // Wraps every page title. Remove it to show page titles as they are.
  titleTemplate: "%s | My App",
  // The document language, for screen readers and search engines.
  lang: "en",
  // Static files served at the site root.
  publicDir: "public",
});
