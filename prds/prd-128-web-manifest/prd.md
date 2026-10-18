# PRD - PRD-128: A new app is installable and has a full icon set

**Type:** feature
**Services:** `@fast/cli`, `create-fast`, docs
**Depends on:** PRD-126 (`FastConfig`)
**Approved:** 2026-10-18 (the user picked "web manifest and app icons"; details decided by the PM under the 2026-10-11 delegation)

## Overview

The base template ships one `public/favicon.ico` and nothing else
(`packages/create-fast/templates/base/public`). There is no web manifest, no
`theme-color`, no Apple touch icon and no SVG icon, so a new app shows a blank tile when
saved to a home screen and a generic icon in most browser tabs. Every developer adds the
same five files and four tags by hand.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Wanted | Yes, a manifest and icon set in new-app defaults (user, 2026-10-18) | Leave to the developer |
| Where it is configured | An `app` block in `fast.config.ts`: `name`, `shortName`, `themeColor`, `backgroundColor`, `icons` (PM, 2026-10-18; user approved 2026-10-18) | A hand-written `public/manifest.webmanifest` only |
| Icon generation | None: the template ships ready-made icons and the config lists them; Fast checks each listed file exists. No image-processing dependency (PM, 2026-10-18; user approved 2026-10-18) | Rasterize sizes from one SVG at build time (adds a native dependency) |
| A hand-written manifest | `public/manifest.webmanifest` wins over the generated one, with one dev notice (PM, 2026-10-18; user approved 2026-10-18) | Error |
| Off switch | Opt-in: no `app` block means no manifest and no new tags. The scaffold writes the block; deleting it turns the feature off | None |

## The shape

```ts
// fast.config.ts
export default defineConfig({
  app: {
    name: "My App",
    shortName: "My App",
    themeColor: "#0f172a",
    backgroundColor: "#ffffff",
    icons: { svg: "/icon.svg", png192: "/icon-192.png", png512: "/icon-512.png", apple: "/apple-touch-icon.png" },
  },
});
```

```html
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0f172a">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
```

## Functional requirements

**FR1 Config.** `app` on `FastConfig`, validated by PRD-126's validator. Colors are CSS
color strings. Each icon path must exist in `public/`; a missing one fails at load with
the key and the path.

**FR2 Manifest.** Dev and `fast start` serve, and `fast build` writes,
`/manifest.webmanifest` with `name`, `short_name`, `start_url: "/"`,
`display: "standalone"`, the colors and the icons with their sizes and types. A public
file wins, with one dev notice.

**FR3 Tags.** The shell carries the four tags in The shape for whichever icons are set.

**FR4 Scaffold.** Every create-fast combination writes the block with the app's name and
ships the four icon files (a neutral Fast-default mark).

## Testing

- CLI: validation (bad color, missing icon file), the served and built manifest, the tags, a public manifest winning, no `app` block giving today's output.
- `verify:scaffold`: icons exist and the manifest validates in every combination.

## Migration

- Docs: a section in the config reference and a short "Icons and installability" page.
- Starters and `apps/website`; `create-fast` templates, then `sync-create-fast`.

## Out of scope

- Service workers and offline support.
- Generating icons from one source image.
- Splash screens.
