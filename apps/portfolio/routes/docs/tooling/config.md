---
title: "fast.config.ts"
---

# fast.config.ts

The app's settings, in one typed file at the project root. The file is optional, and so is every key in it.

## API

```ts
import { defineConfig, type FastConfig } from "@fast/core/config";

function defineConfig(config: FastConfig): FastConfig;
```

`defineConfig` returns its argument unchanged. It exists for the type: completion for every key, a hover that states each key's default, and a type error on a key `FastConfig` does not have. A plain object works too, with or without `satisfies FastConfig`.

Every key Fast reads:

| Key                                          | Type                    | Default                                            | What it does                                                                                                                                                                                                                        |
| -------------------------------------------- | ----------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`                                      | string                  | "Fast App"                                         | The tab title when no page or layout sets one. Never wrapped by a titleTemplate.                                                                                                                                                    |
| `titleTemplate`                              | string or false         | none, titles are not wrapped                       | Wraps every page title; exactly one "%s" marks where the title goes.                                                                                                                                                                |
| `lang`                                       | string or false         | "en"                                               | The `<html lang>` attribute. `false` leaves it out.                                                                                                                                                                                 |
| `viewport`                                   | string or false         | "width=device-width, initial-scale=1"              | The `<meta name="viewport">` content. `false` leaves the tag out.                                                                                                                                                                   |
| `publicDir`                                  | string or false         | "public"                                           | The folder of static files served at the site root. `false` serves none.                                                                                                                                                            |
| `routesDir`                                  | string                  | "routes"                                           | The folder route files live in.                                                                                                                                                                                                     |
| `publicMaxMemoryBytes`                       | number or object        | 256 KB per file, 32 MB in all                      | How much of the public folder `fast start` holds in memory. A number is the per-file limit.                                                                                                                                         |
| `publicMaxMemoryBytes.file`                  | number                  | 262144                                             | A file larger than this many bytes stays a file response.                                                                                                                                                                           |
| `publicMaxMemoryBytes.total`                 | number                  | 33554432                                           | Once this many bytes are held, the rest stay file responses.                                                                                                                                                                        |
| `cache`                                      | object                  | each field's default                               | The page caches: static, ISR and PPR shells.                                                                                                                                                                                        |
| `cache.maxEntries`                           | number                  | 1000                                               | Entries each page cache holds before evicting the least recently used.                                                                                                                                                              |
| `server`                                     | object                  | each field's default                               | How the server renders and answers.                                                                                                                                                                                                 |
| `server.origin`                              | string                  | none, the origin the server listens on             | The http or https origin cache fills render against, in place of the Host header.                                                                                                                                                   |
| `server.constantState`                       | boolean                 | true                                               | `state()` and `store()` are constants on the server. `false` lets server code write them.                                                                                                                                           |
| `server.constantRoutes`                      | boolean                 | true                                               | `fast start` serves handlers proven constant as static responses.                                                                                                                                                                   |
| `server.compression`                         | boolean                 | true                                               | `fast start` compresses text responses with Brotli or gzip. `false` leaves it to a proxy.                                                                                                                                           |
| `server.health`                              | string                  | none, no health route                              | A path such as "/healthz" answering 200, or 503 once shutting down, ahead of middleware.                                                                                                                                            |
| `server.timeout` | number or false | 30000 in fast start, off in fast dev | Milliseconds to produce a response. Set false to disable the deadline. |
| `ssr`                                        | object                  | each field's default                               | Server rendering.                                                                                                                                                                                                                   |
| `ssr.templates`                              | boolean                 | true                                               | Compile server markup to string templates. `FAST_SSR_TEMPLATES` overrides it.                                                                                                                                                       |
| `render`                                     | object                  | each field's default                               | How pages that declare no `renderMode` are rendered.                                                                                                                                                                                |
| `render.default`                             | string                  | "auto"                                             | `"auto"`: `fast build` and `fast dev` make a page static when it reads nothing from the request and loads no data, ssr otherwise. `"ssr"` renders every such page per request.                                                      |
| `dev`                                        | object                  | each field's default                               | `fast dev` warnings and notices.                                                                                                                                                                                                    |
| `dev.warnSharedState`                        | boolean                 | true                                               | Warn when server code writes state every visitor would share.                                                                                                                                                                       |
| `dev.fastUpdateNotice`                       | boolean                 | true                                               | Say when Fast's own server code changed under a running `fast dev`.                                                                                                                                                                 |
| `routes`                                     | object                  | each field's default                               | Route file checks and link marking.                                                                                                                                                                                                 |
| `routes.warnUnknownExports`                  | boolean                 | true                                               | Warn when a route file exports a near miss of a route export, such as `renderMod`.                                                                                                                                                  |
| `routes.ariaCurrent`                         | boolean                 | true                                               | Give the link to the current page `aria-current="page"`. `false` turns it off.                                                                                                                                                      |
| `routes.typedObject`                         | boolean                 | true                                               | Generate the `routes` object and its type from the route scan. `false` turns it off.                                                                                                                                                |
| `studio`                                     | boolean or object       | true, in fast dev only                             | Fast Studio in `fast dev`. `false` turns it off.                                                                                                                                                                                    |
| `studio.path`                                | string                  | "/__studio"                                        | Where `fast dev` mounts Studio.                                                                                                                                                                                                     |
| `studio.mini`                                | boolean                 | true                                               | The mini studio overlay on dev pages. `false` keeps Studio and drops the overlay.                                                                                                                                                   |
| `flows`                                      | boolean or object       | true                                               | Load `flows/**/*.flow.ts` and run the flow runner in `fast dev` and `fast start`. `false` turns both off.                                                                                                                           |
| `flows.pin`                                  | boolean                 | true                                               | Run each flow run on the bundled code it started with. `false` runs every run on the latest code.                                                                                                                                   |
| `flows.pubsub`                               | object                  | none                                               | Share flow pages' live updates between processes, such as an `@fast/cache` instance on Redis. Without it they reach the pages one process serves.                                                                                   |
| `icons`                                      | object                  | each field's default                               | Icon components from `~icons/` imports and `.svg?component` files.                                                                                                                                                                  |
| `icons.sets`                                 | string[]                | every installed @iconify-json set                  | The Iconify sets `.fast/icons.d.ts` types. Needed to type sets from the full `@iconify/json`.                                                                                                                                       |
| `icons.scale`                                | number                  | 1                                                  | Multiplies an icon's default size of `1em`.                                                                                                                                                                                         |
| `icons.defaultClass`                         | string                  | none                                               | A class every icon carries, before the class it is given.                                                                                                                                                                           |
| `security`                                   | object                  | each field's default                               | Security headers, the Content-Security-Policy and the request boundary.                                                                                                                                                             |
| `security.csp`                               | object or false         | Fast's strict policy                               | The Content-Security-Policy on HTML responses. `false` turns it off.                                                                                                                                                                |
| `security.csp.defaultSrc`                    | string[]                | []                                                 | Sources added to `default-src`: the fallback for directives not set on their own.                                                                                                                                                   |
| `security.csp.scriptSrc`                     | string[]                | []                                                 | Sources added to `script-src`: scripts; host sources matter only to browsers without 'strict-dynamic'.                                                                                                                              |
| `security.csp.styleSrc`                      | string[]                | []                                                 | Sources added to `style-src`: stylesheets and style blocks.                                                                                                                                                                         |
| `security.csp.imgSrc`                        | string[]                | []                                                 | Sources added to `img-src`: images.                                                                                                                                                                                                 |
| `security.csp.fontSrc`                       | string[]                | []                                                 | Sources added to `font-src`: fonts.                                                                                                                                                                                                 |
| `security.csp.connectSrc`                    | string[]                | []                                                 | Sources added to `connect-src`: fetch, WebSocket and EventSource.                                                                                                                                                                   |
| `security.csp.mediaSrc`                      | string[]                | []                                                 | Sources added to `media-src`: audio and video.                                                                                                                                                                                      |
| `security.csp.frameSrc`                      | string[]                | []                                                 | Sources added to `frame-src`: what the page embeds.                                                                                                                                                                                 |
| `security.csp.workerSrc`                     | string[]                | []                                                 | Sources added to `worker-src`: workers.                                                                                                                                                                                             |
| `security.csp.manifestSrc`                   | string[]                | []                                                 | Sources added to `manifest-src`: the web app manifest.                                                                                                                                                                              |
| `security.csp.formAction`                    | string[]                | []                                                 | Sources added to `form-action`: where forms submit.                                                                                                                                                                                 |
| `security.csp.frameAncestors`                | string[]                | []                                                 | Sources added to `frame-ancestors`: who may frame the page, in place of 'none'.                                                                                                                                                     |
| `security.csp.baseUri`                       | string[]                | []                                                 | Sources added to `base-uri`: `<base href>`.                                                                                                                                                                                         |
| `security.csp.reportOnly`                    | boolean                 | false                                              | Send the policy as `Content-Security-Policy-Report-Only`: report, block nothing.                                                                                                                                                    |
| `security.csp.styleAttributes`               | boolean                 | true                                               | Allow `style` attributes. `false` makes them need the policy too.                                                                                                                                                                   |
| `security.csp.reportTo`                      | string                  | none                                               | Where browsers send violation reports: a path or an https URL.                                                                                                                                                                      |
| `security.headers`                           | object or false         | each field's default                               | The security headers other than the CSP, on every response. `false` turns them off.                                                                                                                                                 |
| `security.headers.hsts`                      | object or false         | max-age=31536000; includeSubDomains                | `Strict-Transport-Security`, in `fast start` only.                                                                                                                                                                                  |
| `security.headers.hsts.maxAge`               | number                  | 31536000                                           | Seconds browsers keep to https for the site.                                                                                                                                                                                        |
| `security.headers.hsts.includeSubDomains`    | boolean                 | true                                               | Covers every subdomain too.                                                                                                                                                                                                         |
| `security.headers.hsts.preload`              | boolean                 | false                                              | Adds `preload`, for the browsers' preload lists.                                                                                                                                                                                    |
| `security.headers.contentTypeOptions`        | boolean                 | true                                               | `X-Content-Type-Options: nosniff`.                                                                                                                                                                                                  |
| `security.headers.referrerPolicy`            | string or false         | "strict-origin-when-cross-origin"                  | `Referrer-Policy`.                                                                                                                                                                                                                  |
| `security.headers.permissionsPolicy`         | object or false         | camera, microphone, geolocation and payment denied | `Permissions-Policy` by feature, merged over the default. `[]` denies a feature.                                                                                                                                                    |
| `security.headers.crossOriginOpenerPolicy`   | string or false         | "same-origin"                                      | `Cross-Origin-Opener-Policy`.                                                                                                                                                                                                       |
| `security.headers.crossOriginResourcePolicy` | string or false         | "same-origin"                                      | `Cross-Origin-Resource-Policy`.                                                                                                                                                                                                     |
| `security.bodyLimit`                         | number or false         | 1048576                                            | The most bytes a request body may have; a larger one is a 413 before it is read.                                                                                                                                                    |
| `security.json`                              | object                  | each field's default                               | Limits on every JSON body, checked before any schema or handler; a body over one is a 400.                                                                                                                                          |
| `security.json.maxDepth`                     | number or false         | 64                                                 | How deep objects and arrays may nest. `false`: no limit.                                                                                                                                                                            |
| `security.json.maxKeys`                      | number or false         | 1000                                               | The most keys one object may have. `false`: no limit.                                                                                                                                                                               |
| `security.json.maxStringLength`              | number or false         | 1048576                                            | The most characters a string or key may have. `false`: no limit.                                                                                                                                                                    |
| `security.hideErrors`                        | boolean                 | true, in fast start only                           | An unexpected server error answers a generic body with a request id; the log has the rest.                                                                                                                                          |
| `security.csrf`                              | boolean                 | true                                               | An unsafe request with a form, text/plain or untyped body and no CSRF token is a 403.                                                                                                                                               |
| `security.autoPatch`                         | boolean or object       | { critical: true }                                 | Fixes from Fast's signed advisory feed: which severities act, and whether they swap code. `false`: off.                                                                                                                             |
| `security.autoPatch.critical`                | boolean                 | true                                               | Act on critical advisories. An object keeps this on unless it says `critical: false`.                                                                                                                                               |
| `security.autoPatch.high`                    | boolean                 | false                                              | Act on high advisories.                                                                                                                                                                                                             |
| `security.autoPatch.medium`                  | boolean                 | false                                              | Act on medium advisories.                                                                                                                                                                                                           |
| `security.autoPatch.low`                     | boolean                 | false                                              | Act on low advisories.                                                                                                                                                                                                              |
| `security.autoPatch.code`                    | boolean                 | false                                              | Let those advisories swap in Fast's fixed patch release, not only run shields.                                                                                                                                                      |
| `validation`                                 | string, false or object | "required"                                         | `"required"`: `fast build` fails for each endpoint that takes input without a schema. `"optional"` requires none; `false` ignores every schema and stops response stripping, so an undeclared field such as `passwordHash` is sent. |
| `validation.responses`                       | boolean                 | true                                               | Run response schemas, `route({ response })` and `rpc(schema, fn, { response })`. `false` sends what a handler or server function returns as it is.                                                                                  |
| `preferences`                                | object                  | none                                               | Visitor preferences applied to `<html>` before the first paint, each in a `fast-pref-<name>` cookie.                                                                                                                                |
| `seo`                                        | object                  | none, no SEO tags or files                         | Meta description, canonical, Open Graph and Twitter tags on every page, and a generated `sitemap.xml` and `robots.txt`.                                                                                                             |
| `seo.description`                            | string                  | none                                               | The meta description of a page with no `description` of its own or from a layout.                                                                                                                                                   |
| `seo.image`                                  | string                  | none                                               | The default social preview: a path in `public/`, such as `/og.png`, or an http or https URL.                                                                                                                                        |
| `seo.sitemap`                                | boolean                 | true                                               | Generate `sitemap.xml` from the route table and `params()`. `false` turns it off.                                                                                                                                                   |
| `seo.robots`                                 | boolean                 | true                                               | Generate `robots.txt`, naming the sitemap. `false` turns it off.                                                                                                                                                                    |
| `app`                                        | object                  | none, no manifest or icon tags                     | A generated `manifest.webmanifest` and the manifest, theme color and icon tags in every page.                                                                                                                                       |
| `app.name`                                   | string                  | `title`                                            | The installed app's name.                                                                                                                                                                                                           |
| `app.shortName`                              | string                  | `app.name`                                         | The name under a home screen icon, where the full name does not fit.                                                                                                                                                                |
| `app.themeColor`                             | string                  | none                                               | A CSS color for the browser toolbar and the installed app's title bar.                                                                                                                                                              |
| `app.backgroundColor`                        | string                  | none                                               | A CSS color behind the installed app while it starts.                                                                                                                                                                               |
| `app.icons`                                  | object                  | none                                               | Icon files in `public/`, each checked to exist when `fast dev` and `fast build` start.                                                                                                                                              |
| `app.icons.svg`                              | string                  | none                                               | The browser tab icon, an SVG, such as `/icon.svg`.                                                                                                                                                                                  |
| `app.icons.png192`                           | string                  | none                                               | A 192x192 PNG for the manifest, such as `/icon-192.png`.                                                                                                                                                                            |
| `app.icons.png512`                           | string                  | none                                               | A 512x512 PNG for the manifest and install prompts, such as `/icon-512.png`.                                                                                                                                                        |
| `app.icons.apple`                            | string                  | none                                               | The 180x180 PNG iOS uses on the home screen, such as `/apple-touch-icon.png`.                                                                                                                                                       |

The table is the list Fast validates against (`CONFIG_KEYS` in `@fast/core`); a test fails when the two differ, or when the CLI reads a key the list lacks.

```bash
fast config          # each resolved key, its value, and fast.config.ts or default
fast config --json   # the resolved object, defaults filled in
```

## Why

**Typed, like `next.config.ts`, and checked at load as well.** A type only helps in an editor that runs it. The same key list drives a validator that runs when `fast dev`, `fast start` and `fast build` load the file, so a misspelt `publicdir` stops the command and names the key it meant, instead of being ignored while `public/` quietly keeps its default.

**One list, not a check per module.** Each key used to be checked where it was read, and anything unread was silently dropped. The list now carries every key's type, default and summary; the `FastConfig` type, the validator, `fast config` and the table above are all held to it. The per-key checks that existed (`routesDir` inside the app, `server.origin` an http URL, a `titleTemplate` with one `%s`) still run, behind the validator, with the same messages.

**`lang` and the viewport are on by default.** A page without `<html lang>` fails the most basic accessibility audit, and one without a viewport meta renders at desktop width on a phone. Both are wrong for almost every app, so every shell writes them unless told otherwise.

## How to use

`bun create fast` writes this file with the app's name:

```ts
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
  // Security headers and a strict Content-Security-Policy are on by default.
  // To load a script from another origin, list it here (additive, typed):
  // security: {
  //   csp: { scriptSrc: ["https://cdn.example.com"] },
  // },
});
```

The `security` keys are explained in [security headers and CSP](/docs/server/security-headers).
The `preferences` block is explained in [preferences](/docs/rendering/preferences).

An unknown key, at any depth, stops the command:

```
✗ fast.config.ts: unknown key "publicdir". Did you mean "publicDir"?
```

A wrong type names the key path and what it accepts (`fast.config.ts: lang must be a string or false, not 42.`). A file that throws while loading is different: it is reported as a warning and the defaults apply, as before.

Caveats:

- `lang: false` and `viewport: false` drop the attribute and the tag entirely, for an app that writes its own. There is no per-page `lang`.
- The config is read when a command starts. Editing it under a running `fast dev` takes a restart.
- A layout `titleTemplate` and the config's both apply, inner to outer. Set one or the other unless you want titles wrapped twice.
- The `security.json` limits only loosen or tighten the body guard. Its prototype-key check cannot be turned off: a JSON body, `rpc()` argument or socket message with a `__proto__`, `constructor` or `prototype` key at any depth is refused, so a payload with a real `constructor` field needs the field renamed.
- The `security.json` limits are process-wide: one setting for every route, `rpc()` and socket in the app, not per endpoint. For `rpc()` they apply to each argument, not the call's envelope.
- `server.compression` and secrets (BREACH): a compressed response's size can leak a secret in it, when an attacker can make the page reflect input they choose and watch the bytes go by. `fast start` therefore never compresses a response for a request that called `csrfToken()`, or one that sets a cookie. Any other secret written into a page that also reflects request input (an API key, a per-user token in a hidden field, a session value in the HTML) is still compressed. For such a route, send `Cache-Control: no-transform` on its response, or turn compression off for the app with `server: { compression: false }`.
- Under `validation: "required"`, a route handler takes input when it reads `body`, `query`, `params` or `headers` from its context, or reads the body off the request (`request.json()`, `.text()`, `.formData()`, `.arrayBuffer()`, `.blob()`, `.bytes()`, `request.body`). Reading `request.headers` or the URL (`url.searchParams`, `new URL(request.url)`) does not count: auth headers and tracking parameters would flag nearly every handler. A handler that passes its context on whole cannot be read, so it is named too. The full rules, the `rpc()` cases and the accepted gaps are in [validation](/docs/server/validation).

## Compared with

|                            | Fast                                                 | Next.js                     | Astro                  | TanStack Start                          |
| -------------------------- | ---------------------------------------------------- | --------------------------- | ---------------------- | --------------------------------------- |
| File                       | `fast.config.ts`, optional                           | `next.config.ts`, optional  | `astro.config.mjs`     | `vite.config.ts`, with the Start plugin |
| Typed                      | `defineConfig` / `FastConfig`                        | `NextConfig`                | `defineConfig`         | Vite's `defineConfig`                   |
| Checked at load            | Unknown keys and wrong types fail, with a suggestion | Invalid options warn        | Wrong types fail       | Type only                               |
| Print the resolved config  | `fast config`                                        | No                          | No                     | No                                      |
| `<html lang>` and viewport | Written by default, configurable                     | Written in your root layout | Written in your layout | Written in your root route              |

## Examples

Turn the dev warnings off and move Studio:

```ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  dev: { warnSharedState: false, fastUpdateNotice: false },
  studio: { path: "/__panel" },
});
```

An app that writes its own `<html>` attributes and viewport:

```ts
export default defineConfig({ lang: false, viewport: false });
```

What `fast config` prints for the scaffolded file above:

```
title                                       "My App"                                                     fast.config.ts
titleTemplate                               "%s | My App"                                                fast.config.ts
lang                                        "en"                                                         fast.config.ts
viewport                                    "width=device-width, initial-scale=1"                        default
publicDir                                   "public"                                                     fast.config.ts
routesDir                                   "routes"                                                     default
publicMaxMemoryBytes.file                   262144                                                       default
publicMaxMemoryBytes.total                  33554432                                                     default
cache.maxEntries                            1000                                                         default
server.origin                               none, the origin the server listens on                       default
server.constantState                        true                                                         default
server.constantRoutes                       true                                                         default
server.compression                          true                                                         default
ssr.templates                               true                                                         default
render.default                              "auto"                                                       default
dev.warnSharedState                         true                                                         default
dev.fastUpdateNotice                        true                                                         default
routes.warnUnknownExports                   true                                                         default
routes.ariaCurrent                          true                                                         default
routes.typedObject                          true                                                         default
studio.path                                 "/__studio"                                                  default
studio.mini                                 true                                                         default
flows.pin                                   true                                                         default
flows.pubsub                                none                                                         default
icons.sets                                  every installed @iconify-json set                            default
icons.scale                                 1                                                            default
icons.defaultClass                          none                                                         default
security.csp.defaultSrc                     []                                                           default
security.csp.scriptSrc                      []                                                           default
security.csp.styleSrc                       []                                                           default
security.csp.imgSrc                         []                                                           default
security.csp.fontSrc                        []                                                           default
security.csp.connectSrc                     []                                                           default
security.csp.mediaSrc                       []                                                           default
security.csp.frameSrc                       []                                                           default
security.csp.workerSrc                      []                                                           default
security.csp.manifestSrc                    []                                                           default
security.csp.formAction                     []                                                           default
security.csp.frameAncestors                 []                                                           default
security.csp.baseUri                        []                                                           default
security.csp.reportOnly                     false                                                        default
security.csp.styleAttributes                true                                                         default
security.csp.reportTo                       none                                                         default
security.headers.hsts.maxAge                31536000                                                     default
security.headers.hsts.includeSubDomains     true                                                         default
security.headers.hsts.preload               false                                                        default
security.headers.contentTypeOptions         true                                                         default
security.headers.referrerPolicy             "strict-origin-when-cross-origin"                            default
security.headers.permissionsPolicy          {"camera":[],"microphone":[],"geolocation":[],"payment":[]}  default
security.headers.crossOriginOpenerPolicy    "same-origin"                                                default
security.headers.crossOriginResourcePolicy  "same-origin"                                                default

Security headers (fast start; fast dev sends no Strict-Transport-Security):
Content-Security-Policy: default-src 'self'; script-src <nonce or hashes> 'strict-dynamic' 'self' https:; style-src 'self' <nonce or hashes>; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
```

## Running in production

By default, `fast start` allows 30 seconds to return a response. Development
has no application deadline unless configured. Set `server.timeout` to a
positive whole number of milliseconds (up to 2147483647) or `false`.
A handler or page module can export `const timeout = 120_000` or `false`.
The override takes effect when the module is selected, counting from request
entry. Earlier middleware and module loading still use the server setting.

A deadline returns 503 problem JSON with a request ID. Pass `ctx.signal`
to cancellable operations in handlers and loaders, or use `Fast.server.signal`
inside RPCs. Cancellation is cooperative. Blocking code can delay the timer,
and work that ignores the signal can finish after the response. A timeout
does not roll back writes. The deadline ends when the response is returned,
so streaming bodies and upgraded connections can continue. Infrastructure
and transport timeouts still apply.
