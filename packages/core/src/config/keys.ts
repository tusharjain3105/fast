// The single list of fast.config.ts keys. The FastConfig type, the CLI's validator,
// `fast config` and the docs reference table are checked against it, so they cannot drift.

/** A runtime shape a key accepts. `false` is the literal, for keys that turn a feature off. */
export type ConfigValueKind = "string" | "boolean" | "false" | "number" | "object" | "array";

export interface ConfigKeyInfo {
  /** Dotted from the top: `server.origin`. A key with fields is listed before them. */
  readonly path: string;
  /** The value's type as the docs table shows it. */
  readonly type: string;
  readonly accepts: readonly ConfigValueKind[];
  /** The value used when the key is unset; undefined when unset means "none". */
  readonly defaultValue?: unknown;
  /** The default as the docs and the type's doc comment state it. */
  readonly defaultText: string;
  readonly summary: string;
  /** For a string key with a closed set of values: the values it accepts. */
  readonly oneOf?: readonly string[];
}

export const DEFAULT_LANG = "en";
export const DEFAULT_VIEWPORT = "width=device-width, initial-scale=1";
/** The largest request body the server takes by default: 1 MiB. */
export const DEFAULT_BODY_LIMIT = 1_048_576;
/** The body guard's defaults: how deep a JSON body may nest, keys per object, string length. */
export const DEFAULT_JSON_MAX_DEPTH = 64;
export const DEFAULT_JSON_MAX_KEYS = 1000;
export const DEFAULT_JSON_MAX_STRING_LENGTH = 1_048_576;

const BLOCK_DEFAULT = "each field's default";

export const REFERRER_POLICIES = [
  "no-referrer",
  "no-referrer-when-downgrade",
  "origin",
  "origin-when-cross-origin",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
] as const;

export const OPENER_POLICIES = [
  "same-origin",
  "same-origin-allow-popups",
  "noopener-allow-popups",
  "unsafe-none",
] as const;

export const RESOURCE_POLICIES = ["same-origin", "same-site", "cross-origin"] as const;

/** Every feature `permissionsPolicy` takes, as PermissionsFeature lists them. */
export const PERMISSIONS_FEATURES = [
  "accelerometer",
  "autoplay",
  "bluetooth",
  "browsingTopics",
  "camera",
  "displayCapture",
  "encryptedMedia",
  "fullscreen",
  "gamepad",
  "geolocation",
  "gyroscope",
  "hid",
  "idleDetection",
  "localFonts",
  "magnetometer",
  "microphone",
  "midi",
  "payment",
  "pictureInPicture",
  "publickeyCredentialsCreate",
  "publickeyCredentialsGet",
  "screenWakeLock",
  "serial",
  "storageAccess",
  "syncXhr",
  "usb",
  "webShare",
  "xrSpatialTracking",
] as const;

/** The CSP source-list keys, each with the directive it adds to and what it governs. */
export const CSP_SOURCE_KEYS = [
  ["defaultSrc", "default-src", "the fallback for directives not set on their own"],
  [
    "scriptSrc",
    "script-src",
    "scripts; host sources matter only to browsers without 'strict-dynamic'",
  ],
  ["styleSrc", "style-src", "stylesheets and style blocks"],
  ["imgSrc", "img-src", "images"],
  ["fontSrc", "font-src", "fonts"],
  ["connectSrc", "connect-src", "fetch, WebSocket and EventSource"],
  ["mediaSrc", "media-src", "audio and video"],
  ["frameSrc", "frame-src", "what the page embeds"],
  ["workerSrc", "worker-src", "workers"],
  ["manifestSrc", "manifest-src", "the web app manifest"],
  ["formAction", "form-action", "where forms submit"],
  ["frameAncestors", "frame-ancestors", "who may frame the page, in place of 'none'"],
  ["baseUri", "base-uri", "`<base href>`"],
] as const;

const CSP_SOURCE_ENTRIES = CSP_SOURCE_KEYS.map(([key, directive, governs]) => ({
  path: `security.csp.${key}` as const,
  type: "string[]",
  accepts: ["array"] as const,
  defaultValue: [],
  defaultText: "[]",
  summary: `Sources added to \`${directive}\`: ${governs}.`,
}));

export const CONFIG_KEYS = [
  {
    path: "title",
    type: "string",
    accepts: ["string"],
    defaultValue: "Fast App",
    defaultText: '"Fast App"',
    summary: "The tab title when no page or layout sets one. Never wrapped by a titleTemplate.",
  },
  {
    path: "titleTemplate",
    type: "string or false",
    accepts: ["string", "false"],
    defaultText: "none, titles are not wrapped",
    summary: 'Wraps every page title; exactly one "%s" marks where the title goes.',
  },
  {
    path: "lang",
    type: "string or false",
    accepts: ["string", "false"],
    defaultValue: DEFAULT_LANG,
    defaultText: `"${DEFAULT_LANG}"`,
    summary: "The `<html lang>` attribute. `false` leaves it out.",
  },
  {
    path: "viewport",
    type: "string or false",
    accepts: ["string", "false"],
    defaultValue: DEFAULT_VIEWPORT,
    defaultText: `"${DEFAULT_VIEWPORT}"`,
    summary: 'The `<meta name="viewport">` content. `false` leaves the tag out.',
  },
  {
    path: "publicDir",
    type: "string or false",
    accepts: ["string", "false"],
    defaultValue: "public",
    defaultText: '"public"',
    summary: "The folder of static files served at the site root. `false` serves none.",
  },
  {
    path: "markdown",
    type: "false",
    accepts: ["false"],
    defaultText: "on",
    summary:
      "Every page with a `.md` file serves it at `/x.md` and for `Accept: text/markdown`. `false` turns both off.",
  },
  {
    path: "routesDir",
    type: "string",
    accepts: ["string"],
    defaultValue: "routes",
    defaultText: '"routes"',
    summary: "The folder route files live in.",
  },
  {
    path: "publicMaxMemoryBytes",
    type: "number or object",
    accepts: ["number", "object"],
    defaultText: "256 KB per file, 32 MB in all",
    summary:
      "How much of the public folder `fast start` holds in memory. A number is the per-file limit.",
  },
  {
    path: "publicMaxMemoryBytes.file",
    type: "number",
    accepts: ["number"],
    defaultValue: 262144,
    defaultText: "262144",
    summary: "A file larger than this many bytes stays a file response.",
  },
  {
    path: "publicMaxMemoryBytes.total",
    type: "number",
    accepts: ["number"],
    defaultValue: 33554432,
    defaultText: "33554432",
    summary: "Once this many bytes are held, the rest stay file responses.",
  },
  {
    path: "cache",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "The page caches: static, ISR and PPR shells.",
  },
  {
    path: "cache.maxEntries",
    type: "number",
    accepts: ["number"],
    defaultValue: 1000,
    defaultText: "1000",
    summary: "Entries each page cache holds before evicting the least recently used.",
  },
  {
    path: "server",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "How the server renders and answers.",
  },
  {
    path: "server.origin",
    type: "string",
    accepts: ["string"],
    defaultText: "none, the origin the server listens on",
    summary: "The http or https origin cache fills render against, in place of the Host header.",
  },
  {
    path: "server.allowedHosts",
    type: "string[] or false",
    accepts: ["array", "false"],
    defaultText: "local hosts in dev, any in production",
    summary: "Only serve listed hostnames. Other hosts receive 421. `false` disables the check.",
  },
  {
    path: "server.constantState",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "`state()` and `store()` are constants on the server. `false` lets server code write them.",
  },
  {
    path: "server.constantRoutes",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "`fast start` serves handlers proven constant as static responses.",
  },
  {
    path: "server.compression",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "`fast start` compresses text responses with Brotli or gzip. `false` leaves it to a proxy.",
  },
  {
    path: "server.health",
    type: "string",
    accepts: ["string"],
    defaultText: "none, no health route",
    summary:
      'A path such as "/healthz" answering 200, or 503 once shutting down, ahead of middleware.',
  },
  {
    path: "ssr",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "Server rendering.",
  },
  {
    path: "ssr.templates",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Compile server markup to string templates. `FAST_SSR_TEMPLATES` overrides it.",
  },
  {
    path: "render",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "How pages that declare no `renderMode` are rendered.",
  },
  {
    path: "render.default",
    type: "string",
    accepts: ["string"],
    oneOf: ["auto", "ssr"],
    defaultValue: "auto",
    defaultText: '"auto"',
    summary:
      '`"auto"`: `fast build` and `fast dev` make a page static when it reads nothing from the ' +
      'request and loads no data, ssr otherwise. `"ssr"` renders every such page per request.',
  },
  {
    path: "dev",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "`fast dev` warnings and notices.",
  },
  {
    path: "dev.warnSharedState",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Warn when server code writes state every visitor would share.",
  },
  {
    path: "dev.fastUpdateNotice",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Say when Fast's own server code changed under a running `fast dev`.",
  },
  {
    path: "routes",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "Route file checks and link marking.",
  },
  {
    path: "routes.warnUnknownExports",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Warn when a route file exports a near miss of a route export, such as `renderMod`.",
  },
  {
    path: "routes.ariaCurrent",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: 'Give the link to the current page `aria-current="page"`. `false` turns it off.',
  },
  {
    path: "routes.typedObject",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Generate the `routes` object and its type from the route scan. `false` turns it off.",
  },
  {
    path: "studio",
    type: "boolean or object",
    accepts: ["boolean", "object"],
    defaultValue: true,
    defaultText: "true, in fast dev only",
    summary: "Fast Studio in `fast dev`. `false` turns it off.",
  },
  {
    path: "studio.path",
    type: "string",
    accepts: ["string"],
    defaultValue: "/__studio",
    defaultText: '"/__studio"',
    summary: "Where `fast dev` mounts Studio.",
  },
  {
    path: "studio.mini",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "The mini studio overlay on dev pages. `false` keeps Studio and drops the overlay.",
  },
  {
    path: "flows",
    type: "boolean or object",
    accepts: ["boolean", "object"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "Load `flows/**/*.flow.ts` and run the flow runner in `fast dev` and `fast start`. `false` turns both off.",
  },
  {
    path: "flows.pin",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "Run each flow run on the bundled code it started with. `false` runs every run on the latest code.",
  },
  {
    path: "flows.pubsub",
    type: "object",
    accepts: ["object"],
    defaultText: "none",
    summary:
      "Share flow pages' live updates between processes, such as an `@fast/cache` instance on Redis. Without it they reach the pages one process serves.",
  },
  {
    path: "icons",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "Icon components from `~icons/` imports and `.svg?component` files.",
  },
  {
    path: "icons.sets",
    type: "string[]",
    accepts: ["array"],
    defaultText: "every installed @iconify-json set",
    summary:
      "The Iconify sets `.fast/icons.d.ts` types. Needed to type sets from the full `@iconify/json`.",
  },
  {
    path: "icons.scale",
    type: "number",
    accepts: ["number"],
    defaultValue: 1,
    defaultText: "1",
    summary: "Multiplies an icon's default size of `1em`.",
  },
  {
    path: "icons.defaultClass",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "A class every icon carries, before the class it is given.",
  },
  {
    path: "security",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary: "Security headers, the Content-Security-Policy and the request boundary.",
  },
  {
    path: "security.csp",
    type: "object or false",
    accepts: ["object", "false"],
    defaultText: "Fast's strict policy",
    summary: "The Content-Security-Policy on HTML responses. `false` turns it off.",
  },
  ...CSP_SOURCE_ENTRIES,
  {
    path: "security.csp.reportOnly",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Send the policy as `Content-Security-Policy-Report-Only`: report, block nothing.",
  },
  {
    path: "security.csp.styleAttributes",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Allow `style` attributes. `false` makes them need the policy too.",
  },
  {
    path: "security.csp.reportTo",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "Where browsers send violation reports: a path or an https URL.",
  },
  {
    path: "security.headers",
    type: "object or false",
    accepts: ["object", "false"],
    defaultText: BLOCK_DEFAULT,
    summary: "The security headers other than the CSP, on every response. `false` turns them off.",
  },
  {
    path: "security.headers.hsts",
    type: "object or false",
    accepts: ["object", "false"],
    defaultText: "max-age=31536000; includeSubDomains",
    summary: "`Strict-Transport-Security`, in `fast start` only.",
  },
  {
    path: "security.headers.hsts.maxAge",
    type: "number",
    accepts: ["number"],
    defaultValue: 31536000,
    defaultText: "31536000",
    summary: "Seconds browsers keep to https for the site.",
  },
  {
    path: "security.headers.hsts.includeSubDomains",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "Covers every subdomain too.",
  },
  {
    path: "security.headers.hsts.preload",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Adds `preload`, for the browsers' preload lists.",
  },
  {
    path: "security.headers.contentTypeOptions",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary: "`X-Content-Type-Options: nosniff`.",
  },
  {
    path: "security.headers.referrerPolicy",
    type: "string or false",
    accepts: ["string", "false"],
    oneOf: REFERRER_POLICIES,
    defaultValue: "strict-origin-when-cross-origin",
    defaultText: '"strict-origin-when-cross-origin"',
    summary: "`Referrer-Policy`.",
  },
  {
    path: "security.headers.permissionsPolicy",
    type: "object or false",
    accepts: ["object", "false"],
    defaultValue: { camera: [], microphone: [], geolocation: [], payment: [] },
    defaultText: "camera, microphone, geolocation and payment denied",
    summary: "`Permissions-Policy` by feature, merged over the default. `[]` denies a feature.",
  },
  {
    path: "security.headers.crossOriginOpenerPolicy",
    type: "string or false",
    accepts: ["string", "false"],
    oneOf: OPENER_POLICIES,
    defaultValue: "same-origin",
    defaultText: '"same-origin"',
    summary: "`Cross-Origin-Opener-Policy`.",
  },
  {
    path: "security.headers.crossOriginResourcePolicy",
    type: "string or false",
    accepts: ["string", "false"],
    oneOf: RESOURCE_POLICIES,
    defaultValue: "same-origin",
    defaultText: '"same-origin"',
    summary: "`Cross-Origin-Resource-Policy`.",
  },
  {
    path: "security.bodyLimit",
    type: "number or false",
    accepts: ["number", "false"],
    defaultValue: DEFAULT_BODY_LIMIT,
    defaultText: String(DEFAULT_BODY_LIMIT),
    summary: "The most bytes a request body may have; a larger one is a 413 before it is read.",
  },
  {
    path: "security.json",
    type: "object",
    accepts: ["object"],
    defaultText: BLOCK_DEFAULT,
    summary:
      "Limits on every JSON body, checked before any schema or handler; a body over one is a 400.",
  },
  {
    path: "security.json.maxDepth",
    type: "number or false",
    accepts: ["number", "false"],
    defaultValue: DEFAULT_JSON_MAX_DEPTH,
    defaultText: String(DEFAULT_JSON_MAX_DEPTH),
    summary: "How deep objects and arrays may nest. `false`: no limit.",
  },
  {
    path: "security.json.maxKeys",
    type: "number or false",
    accepts: ["number", "false"],
    defaultValue: DEFAULT_JSON_MAX_KEYS,
    defaultText: String(DEFAULT_JSON_MAX_KEYS),
    summary: "The most keys one object may have. `false`: no limit.",
  },
  {
    path: "security.json.maxStringLength",
    type: "number or false",
    accepts: ["number", "false"],
    defaultValue: DEFAULT_JSON_MAX_STRING_LENGTH,
    defaultText: String(DEFAULT_JSON_MAX_STRING_LENGTH),
    summary: "The most characters a string or key may have. `false`: no limit.",
  },
  {
    path: "security.hideErrors",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true, in fast start only",
    summary:
      "An unexpected server error answers a generic body with a request id; the log has the rest.",
  },
  {
    path: "security.csrf",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "An unsafe request with a form, text/plain or untyped body and no CSRF token is a 403.",
  },
  {
    path: "security.autoPatch",
    type: "boolean or object",
    accepts: ["boolean", "object"],
    defaultText: "{ critical: true }",
    summary:
      "Fixes from Fast's signed advisory feed: which severities act, and whether they swap code. `false`: off.",
  },
  {
    path: "security.autoPatch.critical",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "Act on critical advisories. An object keeps this on unless it says `critical: false`.",
  },
  {
    path: "security.autoPatch.high",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Act on high advisories.",
  },
  {
    path: "security.autoPatch.medium",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Act on medium advisories.",
  },
  {
    path: "security.autoPatch.low",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Act on low advisories.",
  },
  {
    path: "security.autoPatch.code",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: false,
    defaultText: "false",
    summary: "Let those advisories swap in Fast's fixed patch release, not only run shields.",
  },
  {
    path: "validation",
    type: "string, false or object",
    accepts: ["string", "false", "object"],
    oneOf: ["required", "optional"],
    defaultValue: "required",
    defaultText: '"required"',
    summary:
      '`"required"`: `fast build` fails for each endpoint that takes input without a schema. ' +
      '`"optional"` requires none; `false` ignores every schema and stops response ' +
      "stripping, so an undeclared field such as `passwordHash` is sent.",
  },
  {
    path: "validation.responses",
    type: "boolean",
    accepts: ["boolean"],
    defaultValue: true,
    defaultText: "true",
    summary:
      "Run response schemas, `route({ response })` and `rpc(schema, fn, { response })`. " +
      "`false` sends what a handler or server function returns as it is.",
  },
  {
    path: "preferences",
    type: "object",
    accepts: ["object"],
    defaultText: "none",
    summary:
      "Visitor preferences applied to `<html>` before the first paint, each in a `fast-pref-<name>` cookie.",
  },
  {
    path: "seo",
    type: "object",
    accepts: ["object"],
    defaultText: "none, no SEO tags or files",
    summary:
      "Meta description, canonical, Open Graph and Twitter tags on every page, and a generated `sitemap.xml` and `robots.txt`.",
  },
  {
    path: "seo.description",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "The meta description of a page with no `description` of its own or from a layout.",
  },
  {
    path: "seo.image",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary:
      "The default social preview: a path in `public/`, such as `/og.png`, or an http or https URL.",
  },
  {
    path: "seo.sitemap",
    type: "boolean",
    accepts: ["boolean"],
    defaultText: "true",
    summary: "Generate `sitemap.xml` from the route table and `params()`. `false` turns it off.",
  },
  {
    path: "seo.robots",
    type: "boolean",
    accepts: ["boolean"],
    defaultText: "true",
    summary: "Generate `robots.txt`, naming the sitemap. `false` turns it off.",
  },
  {
    path: "app",
    type: "object",
    accepts: ["object"],
    defaultText: "none, no manifest or icon tags",
    summary:
      "A generated `manifest.webmanifest` and the manifest, theme color and icon tags in every page.",
  },
  {
    path: "app.name",
    type: "string",
    accepts: ["string"],
    defaultText: "`title`",
    summary: "The installed app's name.",
  },
  {
    path: "app.shortName",
    type: "string",
    accepts: ["string"],
    defaultText: "`app.name`",
    summary: "The name under a home screen icon, where the full name does not fit.",
  },
  {
    path: "app.themeColor",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "A CSS color for the browser toolbar and the installed app's title bar.",
  },
  {
    path: "app.backgroundColor",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "A CSS color behind the installed app while it starts.",
  },
  {
    path: "app.icons",
    type: "object",
    accepts: ["object"],
    defaultText: "none",
    summary:
      "Icon files in `public/`, each checked to exist when `fast dev` and `fast build` start.",
  },
  {
    path: "app.icons.svg",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "The browser tab icon, an SVG, such as `/icon.svg`.",
  },
  {
    path: "app.icons.png192",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "A 192x192 PNG for the manifest, such as `/icon-192.png`.",
  },
  {
    path: "app.icons.png512",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "A 512x512 PNG for the manifest and install prompts, such as `/icon-512.png`.",
  },
  {
    path: "app.icons.apple",
    type: "string",
    accepts: ["string"],
    defaultText: "none",
    summary: "The 180x180 PNG iOS uses on the home screen, such as `/apple-touch-icon.png`.",
  },
] as const satisfies readonly ConfigKeyInfo[];

export type ConfigKeyPath = (typeof CONFIG_KEYS)[number]["path"];

export const CONFIG_KEY_PATHS: ReadonlySet<string> = new Set(CONFIG_KEYS.map((key) => key.path));
