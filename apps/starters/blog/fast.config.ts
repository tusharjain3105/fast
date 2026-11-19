import { defineConfig } from "@fast/core/config";

export default defineConfig({
  // Shown in the browser tab when a page sets no title of its own.
  title: "Blog",
  // Wraps every page title: "Drafts" shows as "Drafts | Blog".
  titleTemplate: "%s | Blog",
  // The document language, for screen readers and search engines.
  lang: "en",
  // Search and link previews: a meta description, canonical and Open Graph tags on every
  // page, and a generated robots.txt. Add server: { origin: "https://your.site" } for
  // canonical URLs and a sitemap.xml; `fast build` reminds you until you do.
  seo: {
    description: "A blog built with Fast: posts, drafts, comments and likes.",
    image: "/og.png",
  },
  // An installable app: /manifest.webmanifest, and the theme color and icon tags on every
  // page. Each icon is a file in public/; swap in your own. Remove to turn it off.
  app: {
    name: "Blog",
    shortName: "Blog",
    themeColor: "#0f172a",
    backgroundColor: "#ffffff",
    icons: {
      svg: "/icon.svg",
      png192: "/icon-192.png",
      png512: "/icon-512.png",
      apple: "/apple-touch-icon.png",
    },
  },
});
