import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "Blog",
  // Wraps every page title: "Drafts" shows as "Drafts | Blog".
  titleTemplate: "%s | Blog",
  // The document language, for screen readers and search engines.
  lang: "en",
});
