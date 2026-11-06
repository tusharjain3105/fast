import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own: the home page.
  title: "Fast",
  // Wraps every page title: "Blog" shows as "Blog | Fast". The title above is never wrapped.
  titleTemplate: "%s | Fast",
  // The document language, for screen readers and search engines.
  lang: "en",
  // PRD-127: the meta description, canonical and Open Graph tags on every page. Canonical
  // URLs and sitemap.xml also need server: { origin }, the site's public URL.
  seo: {
    description:
      "Fast is a full-stack web framework on Bun. Components run once; only the DOM nodes that depend on a changed signal update.",
  },
});
