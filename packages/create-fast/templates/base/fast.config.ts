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
  // An installable app: /manifest.webmanifest, and the theme color and icon tags on
  // every page. Each icon is a file in public/; swap in your own. Remove to turn it off.
  app: {
    name: "My App",
    // Shown under the home screen icon; keep it to about 12 characters.
    shortName: "My App",
    themeColor: "#0f172a",
    backgroundColor: "#ffffff",
    icons: {
      svg: "/icon.svg",
      png192: "/icon-192.png",
      png512: "/icon-512.png",
      apple: "/apple-touch-icon.png",
    },
  },
  // Security headers and a strict Content-Security-Policy are on by default.
  // To load a script from another origin, list it here (additive, typed):
  // security: {
  //   csp: { scriptSrc: ["https://cdn.example.com"] },
  // },
});
