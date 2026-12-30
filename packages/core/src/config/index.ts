// @fast/core/config: the type of fast.config.ts. Every key is optional, and so is the file.
// The members are held to CONFIG_KEYS (./keys.ts), which the CLI validates a config against.

/**
 * `publicMaxMemoryBytes` as an object: both limits of what `fast start` reads from the
 * public folder into memory.
 */
export interface FastPublicMemoryConfig {
  /**
   * A file larger than this many bytes stays a file response.
   *
   * Default: 262144
   */
  file?: number;
  /**
   * Once this many bytes are held, the rest stay file responses.
   *
   * Default: 33554432
   */
  total?: number;
}

/** The page caches: static pages, ISR pages and PPR shells. */
export interface FastCacheConfig {
  /**
   * Entries each page cache holds before evicting the least recently used. A positive integer.
   *
   * Default: 1000
   */
  maxEntries?: number;
}

/**
 * Search and link previews (PRD-127). Without this block Fast writes no SEO tags or files.
 * The site's public URL is `server.origin`.
 */
export interface FastSeoConfig {
  /**
   * The meta description of a page with no `description` export of its own or from a layout.
   *
   * Default: none
   */
  description?: string;
  /**
   * The default social preview image: a path in `public/`, such as `"/og.png"`, or an
   * absolute http or https URL. A path is made absolute against `server.origin`.
   *
   * Default: none
   */
  image?: string;
  /**
   * Generate `sitemap.xml` from the route table and each dynamic page's `params()`.
   *
   * Default: true
   */
  sitemap?: boolean;
  /**
   * Generate `robots.txt`, allowing every crawler and naming the sitemap.
   *
   * Default: true
   */
  robots?: boolean;
}

/**
 * Icon files in `public/`, as root paths. Fast generates no image: each listed file must
 * exist, and `fast dev` and `fast build` stop naming the key when one does not.
 */
export interface FastAppIconsConfig {
  /**
   * The browser tab icon, an SVG, written as `<link rel="icon">` and listed in the manifest.
   *
   * Default: none
   */
  svg?: string;
  /**
   * A 192x192 PNG, listed in the manifest.
   *
   * Default: none
   */
  png192?: string;
  /**
   * A 512x512 PNG, listed in the manifest; install prompts and splash screens use it.
   *
   * Default: none
   */
  png512?: string;
  /**
   * The 180x180 PNG iOS puts on the home screen, written as `<link rel="apple-touch-icon">`.
   *
   * Default: none
   */
  apple?: string;
}

/**
 * The installable app (PRD-128): a generated `/manifest.webmanifest` and its tags in every
 * page. Without this block Fast writes neither. A `public/manifest.webmanifest` wins.
 */
export interface FastAppConfig {
  /**
   * The installed app's name.
   *
   * Default: `title`
   */
  name?: string;
  /**
   * The name under a home screen icon, where the full name does not fit.
   *
   * Default: `app.name`
   */
  shortName?: string;
  /**
   * A CSS color for the browser toolbar and the installed app's title bar, written as
   * `<meta name="theme-color">` and into the manifest.
   *
   * Default: none
   */
  themeColor?: string;
  /**
   * A CSS color behind the installed app while it starts.
   *
   * Default: none
   */
  backgroundColor?: string;
  /**
   * Icon files in `public/`.
   *
   * Default: none
   */
  icons?: FastAppIconsConfig;
}

/** How the server renders and answers. */
export interface FastServerConfig {
  /**
   * The origin cache fills render against, such as `"https://example.com"`. A cached page is
   * served to every visitor, so it must not see the Host header one visitor sent.
   *
   * Default: none, the origin the server listens on
   */
  origin?: string;
  /**
   * Exact hostnames without ports. Set false to disable the host check.
   *
   * Default: local hosts in dev, any in production
   */
  allowedHosts?: readonly string[] | false;
  /**
   * `state()` and `store()` are constants on the server, so one visitor's write never
   * reaches another. `false` lets server code write them.
   *
   * Default: true
   */
  constantState?: boolean;
  /**
   * `fast start` calls a route handler proven constant once, and serves its response as a
   * static route.
   *
   * Default: true
   */
  constantRoutes?: boolean;
  /**
   * `fast start` compresses HTML, JS, CSS, JSON and SVG responses over 1 KB with Brotli,
   * or gzip, as the request accepts. `false` for an app behind a proxy that compresses.
   *
   * Default: true
   */
  compression?: boolean;
  /**
   * A path such as `"/healthz"` that answers `200 {"status":"ok"}`, and
   * `503 {"status":"stopping"}` once `fast start` gets SIGTERM or SIGINT, for a load balancer
   * or a container health check. It answers ahead of middleware and routes, with
   * `Cache-Control: no-store`. A route or public file at the same path stops the server at
   * startup, and a path under `/__` is refused.
   *
   * Default: none, no health route
   */
  health?: string;
}

/** Server rendering. */
export interface FastSsrConfig {
  /**
   * Compile server modules' markup to string templates. `false` renders every element
   * through the JSX runtime. `FAST_SSR_TEMPLATES` overrides it either way.
   *
   * Default: true
   */
  templates?: boolean;
}

/** How pages that declare no `renderMode` are rendered (PRD-160). */
export interface FastRenderConfig {
  /**
   * `"auto"`: `fast build` and `fast dev` make a page static when it reads nothing from the
   * request and loads no data, ssr otherwise. `"ssr"` renders every such page per request. A page's own
   * `export const renderMode` always wins.
   *
   * Default: "auto"
   */
  default?: "auto" | "ssr";
}

/** `fast dev` warnings and notices. */
export interface FastDevConfig {
  /**
   * Warn when server code writes `state()` or `store()` that every visitor would share.
   *
   * Default: true
   */
  warnSharedState?: boolean;
  /**
   * Say when Fast's own server code changed under a running `fast dev`.
   *
   * Default: true
   */
  fastUpdateNotice?: boolean;
}

/** Route file checks in `fast dev` and `fast build`, and link marking. */
export interface FastRoutesConfig {
  /**
   * Warn when a route file exports a near miss of a route export, such as `renderMod`.
   *
   * Default: true
   */
  warnUnknownExports?: boolean;
  /**
   * Give an internal link to the current page `aria-current="page"`, on the server and on
   * every navigation. An `aria-current` the link sets itself always wins.
   *
   * Default: true
   */
  ariaCurrent?: boolean;
  /**
   * Generate the `routes` object (`routes.about` is `"/about"`) and its type from the route
   * scan. `false` generates neither, and reading `routes` throws an error naming this switch.
   *
   * Default: true
   */
  typedObject?: boolean;
}

/** Fast Studio, as an object. */
export interface FastStudioConfig {
  /**
   * Where `fast dev` mounts Studio.
   *
   * Default: "/__studio"
   */
  path?: string;
  /**
   * The mini studio overlay on every dev page. `false` keeps Studio and drops the overlay;
   * ⌥F hides it in one browser.
   *
   * Default: true
   */
  mini?: boolean;
}

/** Flows (PRD-149): which code a run executes. */
export interface FastFlowsConfig {
  /**
   * Runs finish on the bundled flow code they started with. `false` runs every run on
   * the latest code; `fast dev` never pins.
   *
   * Default: true
   */
  pin?: boolean;
  /**
   * Shares live updates between processes: each change to a run is published here, and
   * every process pushes it to the pages it serves. An `@fast/cache` instance on Redis
   * fits as it is. Without it, live updates reach the pages one process serves.
   *
   * Default: none
   */
  pubsub?: {
    publish(channel: string, payload: unknown): Promise<void>;
    subscribe(channel: string, handler: (payload: unknown) => void): Promise<() => Promise<void>>;
  };
}

/** Icon components: `~icons/<set>/<name>` imports and `.svg?component` files. */
export interface FastIconsConfig {
  /**
   * The Iconify sets `fast dev` and `fast build` type in `.fast/icons.d.ts`, by name
   * (`"lucide"`). Without it every installed `@iconify-json/*` set is typed; with only the
   * full `@iconify/json` installed, list the sets you use here.
   *
   * Default: every installed @iconify-json set
   */
  sets?: string[];
  /**
   * Multiplies an icon's default size of `1em`. A `width` or `height` prop still wins.
   *
   * Default: 1
   */
  scale?: number;
  /**
   * A class every icon carries, before the class it is given.
   *
   * Default: none
   */
  defaultClass?: string;
}

/**
 * A source a CSP directive can add: `'self'`, a scheme such as `data:`, a host such as
 * `https://cdn.example.com` or `*.example.com`, or a hash. `'unsafe-inline'`, `'unsafe-eval'`
 * and a bare `*` are not sources Fast accepts.
 */
export type CspSource = "'self'" | CspSchemeSource | CspHostSource | CspHashSource;

/** A source `scriptSrc` and `workerSrc` can add: no `data:` or `blob:`, which would run any code. */
export type CspScriptSource = "'self'" | "https:" | CspHostSource | CspHashSource;

export type CspSchemeSource = "https:" | "http:" | "wss:" | "ws:" | "data:" | "blob:";

export type CspHostSource =
  `${"http" | "https" | "ws" | "wss"}://${string}` | `${string}.${string}` | `${string}:${number}`;

export type CspHashSource = `'sha256-${string}'` | `'sha384-${string}'` | `'sha512-${string}'`;

/** Who may use a Permissions-Policy feature: `"self"`, `"*"` or an origin. Empty denies it. */
export type PermissionsAllowlist = Array<"self" | "*" | `https://${string}` | `http://${string}`>;

/** The Permissions-Policy features `permissionsPolicy` can set, camel-cased. */
export type PermissionsFeature =
  | "accelerometer"
  | "autoplay"
  | "bluetooth"
  | "browsingTopics"
  | "camera"
  | "displayCapture"
  | "encryptedMedia"
  | "fullscreen"
  | "gamepad"
  | "geolocation"
  | "gyroscope"
  | "hid"
  | "idleDetection"
  | "localFonts"
  | "magnetometer"
  | "microphone"
  | "midi"
  | "payment"
  | "pictureInPicture"
  | "publickeyCredentialsCreate"
  | "publickeyCredentialsGet"
  | "screenWakeLock"
  | "serial"
  | "storageAccess"
  | "syncXhr"
  | "usb"
  | "webShare"
  | "xrSpatialTracking";

export type ReferrerPolicyValue =
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";

export type CrossOriginOpenerPolicyValue =
  "same-origin" | "same-origin-allow-popups" | "noopener-allow-popups" | "unsafe-none";

export type CrossOriginResourcePolicyValue = "same-origin" | "same-site" | "cross-origin";

/**
 * The Content-Security-Policy. Each source list adds to Fast's strict baseline and never
 * replaces it; a directive the baseline leaves to `default-src` starts from that list.
 */
export interface FastCspConfig {
  /**
   * Sources added to `default-src`, the fallback for directives not set on their own.
   *
   * Default: []
   */
  defaultSrc?: CspSource[];
  /**
   * Sources added to `script-src`. Under `'strict-dynamic'`, browsers that support it trust
   * scripts by Fast's nonce or hash and what those load, and ignore host sources.
   *
   * Default: []
   */
  scriptSrc?: CspScriptSource[];
  /**
   * Sources added to `style-src`, such as a stylesheet host.
   *
   * Default: []
   */
  styleSrc?: CspSource[];
  /**
   * Sources added to `img-src`.
   *
   * Default: []
   */
  imgSrc?: CspSource[];
  /**
   * Sources added to `font-src`.
   *
   * Default: []
   */
  fontSrc?: CspSource[];
  /**
   * Sources added to `connect-src`: what fetch, WebSocket and EventSource may reach.
   *
   * Default: []
   */
  connectSrc?: CspSource[];
  /**
   * Sources added to `media-src`.
   *
   * Default: []
   */
  mediaSrc?: CspSource[];
  /**
   * Sources added to `frame-src`: what the page may embed.
   *
   * Default: []
   */
  frameSrc?: CspSource[];
  /**
   * Sources added to `worker-src`.
   *
   * Default: []
   */
  workerSrc?: CspScriptSource[];
  /**
   * Sources added to `manifest-src`.
   *
   * Default: []
   */
  manifestSrc?: CspSource[];
  /**
   * Sources added to `form-action`: where forms may submit.
   *
   * Default: []
   */
  formAction?: CspSource[];
  /**
   * Sources allowed to frame the page, in place of `frame-ancestors 'none'`.
   *
   * Default: []
   */
  frameAncestors?: CspSource[];
  /**
   * Sources added to `base-uri`.
   *
   * Default: []
   */
  baseUri?: CspSource[];
  /**
   * Send the policy as `Content-Security-Policy-Report-Only`: violations are reported and
   * nothing is blocked, to see what the policy would break first. Browsers ignore
   * `frame-ancestors` in a report-only policy, so the page has no clickjacking protection
   * while this is on.
   *
   * Default: false
   */
  reportOnly?: boolean;
  /**
   * Allow `style="..."` attributes (`style-src-attr 'unsafe-inline'`). An attribute cannot run
   * script; `false` makes them need the policy too, which breaks server-rendered `style={{...}}`.
   *
   * Default: true
   */
  styleAttributes?: boolean;
  /**
   * Where browsers send violation reports: a path such as `"/csp-report"` or an https URL.
   *
   * Default: none
   */
  reportTo?: string;
}

/** HTTP Strict Transport Security, sent by `fast start` only. */
export interface FastHstsConfig {
  /**
   * Seconds browsers keep to https for the site.
   *
   * Default: 31536000
   */
  maxAge?: number;
  /**
   * Covers every subdomain too.
   *
   * Default: true
   */
  includeSubDomains?: boolean;
  /**
   * Adds `preload`, for the browsers' preload lists.
   *
   * Default: false
   */
  preload?: boolean;
}

/** The response headers other than the CSP. Each one also accepts `false`. */
export interface FastSecurityHeadersConfig {
  /**
   * `Strict-Transport-Security`, in `fast start` only: over plain http in `fast dev` it would
   * lock the browser out of localhost.
   *
   * Default: max-age=31536000; includeSubDomains
   */
  hsts?: FastHstsConfig | false;
  /**
   * `X-Content-Type-Options: nosniff`.
   *
   * Default: true
   */
  contentTypeOptions?: boolean;
  /**
   * `Referrer-Policy`.
   *
   * Default: "strict-origin-when-cross-origin"
   */
  referrerPolicy?: ReferrerPolicyValue | false;
  /**
   * `Permissions-Policy`, by feature: who may use it, `[]` for nobody. Merged over the
   * default, so `{ camera: ["self"] }` allows the camera and keeps the rest denied.
   *
   * Default: camera, microphone, geolocation and payment denied
   */
  permissionsPolicy?: Partial<Record<PermissionsFeature, PermissionsAllowlist>> | false;
  /**
   * `Cross-Origin-Opener-Policy`.
   *
   * Default: "same-origin"
   */
  crossOriginOpenerPolicy?: CrossOriginOpenerPolicyValue | false;
  /**
   * `Cross-Origin-Resource-Policy`.
   *
   * Default: "same-origin"
   */
  crossOriginResourcePolicy?: CrossOriginResourcePolicyValue | false;
}

/** `security.json`: each limit a positive whole number, or `false` for none. */
export interface FastSecurityJsonConfig {
  /**
   * How deep objects and arrays may nest; `{ "a": [1] }` is 2 deep.
   *
   * Default: 64
   */
  maxDepth?: number | false;
  /**
   * The most keys one object may have.
   *
   * Default: 1000
   */
  maxKeys?: number | false;
  /**
   * The most characters (UTF-16 code units) a string or an object key may have.
   *
   * Default: 1048576
   */
  maxStringLength?: number | false;
}

/**
 * `security.autoPatch` as an object (PRD-159): which advisories from Fast's signed feed act on
 * this server. A chosen severity's shields run; `code` also lets those advisories swap in
 * Fast's patch release with no downtime.
 */
export interface FastAutoPatchConfig {
  /**
   * Act on critical advisories. An object keeps this on unless it says `critical: false`:
   * `{ high: true }` acts on critical and high.
   *
   * Default: true
   */
  critical?: boolean;
  /**
   * Act on high advisories.
   *
   * Default: false
   */
  high?: boolean;
  /**
   * Act on medium advisories.
   *
   * Default: false
   */
  medium?: boolean;
  /**
   * Act on low advisories.
   *
   * Default: false
   */
  low?: boolean;
  /**
   * Let the chosen advisories swap in Fast's fixed patch release, not only run shields.
   *
   * Default: false
   */
  code?: boolean;
}

/**
 * Security headers and the Content-Security-Policy on every response the server sends, and
 * what the server refuses at the request boundary.
 */
export interface FastSecurityConfig {
  /**
   * The Content-Security-Policy, on HTML responses. `false` turns it off.
   *
   * Default: Fast's strict policy
   */
  csp?: FastCspConfig | false;
  /**
   * The other security headers, on every response. `false` turns them all off.
   *
   * Default: each field's default
   */
  headers?: FastSecurityHeadersConfig | false;
  /**
   * The most bytes a request body may have. A larger body is refused with 413 before it is
   * read, by its `Content-Length` or as it arrives. A body under it is held in memory whole,
   * so this is also each request's memory bound; `false` removes the cap and the bound.
   *
   * Default: 1048576
   */
  bodyLimit?: number | false;
  /**
   * Limits on every JSON body Fast parses (route `ctx.body`, `route()` bodies, `rpc()`
   * calls), checked before any schema or handler. A body over one, or with a
   * `__proto__`, `constructor` or `prototype` key at any depth, is a 400.
   *
   * Default: each field's default
   */
  json?: FastSecurityJsonConfig;
  /**
   * In `fast start`, an unexpected throw in a handler, loader, page, middleware or `rpc()`
   * answers a generic body with a request id; the server log has the message, stack and
   * cause under that id. `error(status, message)` still sends its message. `fast dev` always
   * shows the error. `false` sends the message from handlers, `rpc()` and middleware in
   * production; a failed page still shows a plain "Internal Server Error" page.
   *
   * Default: true, in fast start only
   */
  hideErrors?: boolean;
  /**
   * A POST, or a PUT, PATCH or DELETE with a body, whose body is form-encoded, multipart,
   * `text/plain`, untyped or absent must carry the visitor's CSRF token (a `_csrf` field or
   * the `X-Fast-Csrf` header) matching its cookie, which `csrfToken()` issues, or it is
   * refused with 403 before any middleware or handler runs. A method no handler takes
   * still answers 405. JSON is refused cross-site by the browser's preflight and needs no
   * token. A route opts out with `export const csrf = false`; `false` here turns the check
   * off for the app.
   *
   * Default: true
   */
  csrf?: boolean;
  /**
   * Security fixes from Fast's signed advisory feed, applied by the running server.
   * `false` turns off every fetch, shield and swap; `true` acts on every severity and swaps
   * code. `FAST_ADVISORY_FEED=off` also turns it off.
   *
   * Default: { critical: true }
   */
  autoPatch?: boolean | FastAutoPatchConfig;
}

/** `validation` as an object: input stays `"required"`, and these fields are set. */
export interface FastValidationConfig {
  /**
   * Run response schemas: what a handler returns is sent as the schema's output, with
   * undeclared fields removed. `false` sends what a handler returns as it is.
   *
   * Default: true
   */
  responses?: boolean;
}

/**
 * Where a preference's value goes on `<html>`: an attribute name (`"data-theme"`), a class
 * made of a prefix and the value (`{ class: "theme-" }` gives `theme-dark`; a `values`
 * preference only), or a CSS custom property (`{ cssVar: "--font-scale" }`).
 */
export type FastPreferenceTarget = string | { class: string } | { cssVar: `--${string}` };

/**
 * What `"system"` means: the value follows `query` (`match` when it matches, `else` when it
 * does not) until the visitor chooses one.
 */
export interface FastPreferenceSystem<V> {
  query: string;
  match: V;
  else: V;
}

interface FastPreferenceFields<V> {
  /**
   * The value before the visitor chooses one: a value, or `"system"` to follow `system.query`.
   */
  default: V | "system";
  /** Makes `"system"` a choice: the media query and the value for each outcome. */
  system?: FastPreferenceSystem<V>;
  /** Where the value goes on `<html>`. Default: the attribute `data-<name>`, kebab-cased. */
  target?: FastPreferenceTarget;
  /**
   * Runs in the head script after the target is set, with the applied value and `<html>`.
   * Its source is copied into the page, so it may use only its parameters and browser
   * globals (`document`, `Math`, ...): no imports and no variables from fast.config.ts.
   */
  apply?: (value: V, html: HTMLElement) => void;
}

/** A preference with a closed list of values: `values: ["light", "dark"]`. */
export interface FastListPreference extends FastPreferenceFields<string> {
  values: readonly string[];
  type?: undefined;
}

/** A number preference: `type: "number"`, between `min` and `max`, on `step` when set. */
export interface FastNumberPreference extends FastPreferenceFields<number> {
  type: "number";
  min: number;
  max: number;
  step?: number;
  values?: undefined;
}

/** A string preference: `type: "string"`, the whole value matching `pattern`. */
export interface FastStringPreference extends FastPreferenceFields<string> {
  type: "string";
  pattern: RegExp;
  values?: undefined;
}

/** One preference: a list of values, a number or a string. */
export type FastPreferenceConfig = FastListPreference | FastNumberPreference | FastStringPreference;

/** The `preferences` block: any name, each one a preference. */
export type FastPreferencesConfig = Record<string, FastPreferenceConfig>;

// An entry's own shape, picked by its `type`, so `apply` gets its parameter types while
// defineConfig keeps the literal values. A separate alias: written inline in the mapped
// type below, inference loses the literals.
type PreferenceShape<T> = T extends { type: "number" }
  ? FastNumberPreference
  : T extends { type: "string" }
    ? FastStringPreference
    : FastListPreference;

type PreferenceShapes<P> = { [K in keyof P]: PreferenceShape<P[K]> };

/**
 * The default export of fast.config.ts. Write it with `defineConfig` for completion and a type
 * check; an unknown key is also refused when Fast loads the file.
 *
 * ```ts
 * import { defineConfig } from "@fast/core/config";
 *
 * export default defineConfig({ title: "My App", lang: "en" });
 * ```
 */
export interface FastConfig<P extends FastPreferencesConfig = FastPreferencesConfig> {
  /**
   * The tab title when no page or layout sets one. Never wrapped by a `titleTemplate`.
   *
   * Default: "Fast App"
   */
  title?: string;
  /**
   * Wraps every page title, inside any layout's `titleTemplate`; exactly one `%s` marks
   * where the title goes. `false` turns off wrapping.
   *
   * @example titleTemplate: "%s | My App"
   *
   * Default: none, titles are not wrapped
   */
  titleTemplate?: string | false;
  /**
   * The document language, written as `<html lang>`, for screen readers and search
   * engines. `false` leaves the attribute out, for an app that writes its own.
   *
   * Default: "en"
   */
  lang?: string | false;
  /**
   * The content of `<meta name="viewport">`. `false` leaves the tag out, for an app that
   * writes its own.
   *
   * Default: "width=device-width, initial-scale=1"
   */
  viewport?: string | false;
  /**
   * The folder of static files served at the site root, inside the app. `false` serves none.
   *
   * Default: "public"
   */
  publicDir?: string | false;
  /**
   * Serves each page backed by a `.md` file as markdown, at `/x.md` and at `/x` for
   * `Accept: text/markdown`. `false` removes both.
   *
   * Default: on
   */
  markdown?: false;
  /**
   * The folder route files live in, inside the app.
   *
   * Default: "routes"
   */
  routesDir?: string;
  /**
   * How much of the public folder `fast start` holds in memory. A number is the per-file
   * limit in bytes; an object sets the per-file and total limits.
   *
   * Default: 256 KB per file, 32 MB in all
   */
  publicMaxMemoryBytes?: number | FastPublicMemoryConfig;
  /**
   * The page caches.
   *
   * Default: each field's default
   */
  cache?: FastCacheConfig;
  /**
   * How the server renders and answers.
   *
   * Default: each field's default
   */
  server?: FastServerConfig;
  /**
   * Server rendering.
   *
   * Default: each field's default
   */
  ssr?: FastSsrConfig;
  /**
   * How pages that declare no `renderMode` are rendered.
   *
   * Default: each field's default
   */
  render?: FastRenderConfig;
  /**
   * `fast dev` warnings and notices.
   *
   * Default: each field's default
   */
  dev?: FastDevConfig;
  /**
   * Route file checks and link marking.
   *
   * Default: each field's default
   */
  routes?: FastRoutesConfig;
  /**
   * Fast Studio, served by `fast dev` and never by `fast start`. `false` turns it off; an
   * object moves it.
   *
   * Default: true, in fast dev only
   */
  studio?: boolean | FastStudioConfig;
  /**
   * Flows: `fast dev` and `fast start` import every `.flow.ts` file under `flows/` and run
   * the flow runner when at least one exists. `false` loads none and starts no runner; an
   * object configures them.
   *
   * Default: true
   */
  flows?: boolean | FastFlowsConfig;
  /**
   * Icon components from Iconify sets and SVG files.
   *
   * Default: each field's default
   */
  icons?: FastIconsConfig;
  /**
   * Security headers, the Content-Security-Policy and the request boundary.
   *
   * Default: each field's default
   */
  security?: FastSecurityConfig;
  /**
   * Schemas on route handlers and server functions. `"required"`: `fast build` fails, and
   * `fast dev` shows an overlay error, for each route handler that reads `body`, `query`,
   * `params` or `headers`, and each `rpc()` with parameters, that has no schema.
   * `"optional"`: schemas run where given, none is required. `false`: every schema is
   * ignored, input and response, so an undeclared field such as `passwordHash` is sent;
   * the JSON body guard stays on. An object keeps
   * `"required"` and sets its fields, as `{ responses: false }`.
   *
   * Default: "required"
   */
  validation?: "required" | "optional" | false | FastValidationConfig;
  /**
   * Visitor preferences right on the first paint (theme, density, font scale), each stored
   * in a `fast-pref-<name>` cookie and applied to `<html>` by a script Fast puts first in
   * `<head>`, hashed or nonced under the CSP. Read and written with `preference(name)`.
   * Style from the attribute, so a `system` default also follows the OS with JavaScript off:
   * `@media (prefers-color-scheme: dark) { :root:not([data-theme]) { ... } }`.
   *
   * Default: none
   */
  preferences?: P;
  /**
   * Meta description, canonical, Open Graph and Twitter tags on every page, and a generated
   * `sitemap.xml` and `robots.txt`. Absolute URLs are built on `server.origin`.
   *
   * @example seo: { description: "One sentence about the app", image: "/og.png" }
   *
   * Default: none, no SEO tags or files
   */
  seo?: FastSeoConfig;
  /**
   * An installable app: a generated `manifest.webmanifest`, and the manifest, `theme-color`,
   * SVG icon and Apple touch icon tags in every page. Each listed icon must be in `public/`.
   *
   * @example app: { name: "My App", themeColor: "#0f172a", icons: { svg: "/icon.svg" } }
   *
   * Default: none, no manifest or icon tags
   */
  app?: FastAppConfig;
}

/**
 * Returns `config` as it is. It exists for the type: completion, a check of every key, and
 * the literal types of `preferences`, which `preference(name)` is typed from.
 */
export function defineConfig<const P extends FastPreferencesConfig = {}>(
  config: FastConfig<P> & { preferences?: P & PreferenceShapes<P> },
): FastConfig<P> {
  return config;
}
