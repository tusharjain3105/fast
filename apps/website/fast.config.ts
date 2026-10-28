import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own: the home page.
  title: "Fast",
  // Wraps every page title: "Blog" shows as "Blog | Fast". The title above is never wrapped.
  titleTemplate: "%s | Fast",
  // The document language, for screen readers and search engines.
  lang: "en",
});
