import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "Blog",
  // Wraps every page title: "Drafts" shows as "Drafts | Blog".
  titleTemplate: "%s | Blog",
  // The document language, for screen readers and search engines.
  lang: "en",
  // The API routes take input without schemas yet; PRD-145 task 5 adds them and removes this.
  validation: "optional",
});
