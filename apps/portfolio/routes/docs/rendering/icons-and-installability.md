---
title: "Icons and installability"
---

# Icons and installability

A web manifest at `/manifest.webmanifest`, and the manifest link, `theme-color`, SVG icon and Apple touch icon tags on every page, all from one `app` block in `fast.config.ts`. Without the block Fast writes none of them.

## API

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  app: {
    name: "My App", // the installed app's name; default: title
    shortName: "My App", // under the home screen icon; default: name
    themeColor: "#0f172a", // browser toolbar and title bar, a CSS color
    backgroundColor: "#ffffff", // behind the app while it starts, a CSS color
    icons: {
      svg: "/icon.svg", // tab icon and manifest, any size
      png192: "/icon-192.png", // manifest, 192x192
      png512: "/icon-512.png", // manifest, 512x512
      apple: "/apple-touch-icon.png", // iOS home screen, 180x180
    },
  },
});
```

| Key                   | Type   | Default    | What it does                                                                             |
| --------------------- | ------ | ---------- | ---------------------------------------------------------------------------------------- |
| `app.name`            | string | `title`    | The manifest's `name`.                                                                   |
| `app.shortName`       | string | `app.name` | The manifest's `short_name`.                                                             |
| `app.themeColor`      | string | none       | `<meta name="theme-color">` and the manifest's `theme_color`.                            |
| `app.backgroundColor` | string | none       | The manifest's `background_color`.                                                       |
| `app.icons.svg`       | string | none       | `<link rel="icon" type="image/svg+xml">` and a manifest icon with `sizes: "any"`.        |
| `app.icons.png192`    | string | none       | A manifest icon, `192x192`, `image/png`.                                                 |
| `app.icons.png512`    | string | none       | A manifest icon, `512x512`, `image/png`.                                                 |
| `app.icons.apple`     | string | none       | `<link rel="apple-touch-icon">`. Not in the manifest, which iOS does not read for icons. |

The tags each page carries, after the SEO tags:

```html
<link rel="manifest" href="/manifest.webmanifest" />
<meta name="theme-color" content="#0f172a" />
<link rel="icon" href="/icon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
```

The manifest also sets `start_url: "/"` and `display: "standalone"`.

## Why

A new app saved to a home screen showed a blank tile, and most browser tabs showed a generic icon, because every app had to add the same five files and four tags by hand. Fast already knows the app's name (`title`), so one block writes the manifest and the tags.

Fast generates no image. Rasterizing PNG sizes from one SVG needs a native image dependency, so the icons are files you ship and the config lists. `bun create fast` ships a neutral set to replace.

It is opt-in. An app without an `app` block serves byte for byte what it did before, and no new route.

## How to use

`bun create fast` writes the block with the app's name and puts `icon.svg`, `icon-192.png`, `icon-512.png` and `apple-touch-icon.png` in `public/`. Replace the four files with your own at the same sizes, and set the colors. Delete the block to turn it all off.

- **Checked at start**: `fast dev` and `fast build` stop when a listed icon is not a file in the public folder, naming the key and the path: `fast.config.ts app.icons.apple names "/apple-touch-icon.png", which is not a file in public/.` `fast start` serves the copy the build checked.
- **Icon paths** are root paths inside `public/`, such as `/icon.svg`: never a URL, a `javascript:` or other scheme, `..`, a hidden name or a query. `svg` must end in `.svg`, the others in `.png`.
- **Colors** are CSS colors: hex (`#0f172a`), a named color (`white`) or a color function (`rgb()`, `hsl()`, `oklch()`, `color()`). Anything else fails at load.
- **Serving**: `fast dev` builds the manifest per request; `fast build` writes it beside the public files and `fast start` serves it as `application/manifest+json`.
- **Your own file wins**: a `public/manifest.webmanifest` is served instead of the generated one, and `fast dev` says so once. A route at `/manifest.webmanifest` wins too. The tags stay.
- **Tags** are in the served HTML of every render mode (SSR, static, ISR, PPR) and in `fast build`'s pre-rendered files. They are the same on every page, so client navigation leaves them in place.
- **Escaping**: the manifest is JSON-encoded, and every attribute value in the tags is escaped.
- **CSP**: the tags are a `<link>` and a `<meta>`, so they need no nonce or hash. The manifest is same-origin, which `manifest-src` always allows: its sources start from `default-src 'self'`, and `security.csp.manifestSrc` adds to them.

## Compared with

|                           | Fast                           | Next.js                                 | Astro                         | TanStack Start   |
| ------------------------- | ------------------------------ | --------------------------------------- | ----------------------------- | ---------------- |
| Manifest                  | generated from `app`           | `app/manifest.ts` you write             | static file or an integration | static file      |
| Theme color and icon tags | written from `app`             | `metadata.icons`, `viewport.themeColor` | by hand in a layout           | `head()` by hand |
| Icon files checked        | at `fast dev` and `fast build` | no                                      | no                            | no               |
| Icon generation           | none, you ship the files       | from `app/icon.png` at build            | integration                   | none             |
| Off switch                | no `app` block                 | n/a                                     | n/a                           | n/a              |

## Examples

Only a tab icon and a theme color:

```ts
export default defineConfig({
  app: { themeColor: "rebeccapurple", icons: { svg: "/icon.svg" } },
});
```

A hand-written manifest with fields Fast does not write, such as `shortcuts`:

```json
// public/manifest.webmanifest
{
  "name": "My App",
  "start_url": "/",
  "display": "standalone",
  "icons": [{ "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }],
  "shortcuts": [{ "name": "New post", "url": "/new" }]
}
```

Keep the `app` block for the tags; the file in `public/` is served at `/manifest.webmanifest` instead.
