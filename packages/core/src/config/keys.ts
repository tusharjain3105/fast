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
}

export const DEFAULT_LANG = "en";
export const DEFAULT_VIEWPORT = "width=device-width, initial-scale=1";

const BLOCK_DEFAULT = "each field's default";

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
] as const satisfies readonly ConfigKeyInfo[];

export type ConfigKeyPath = (typeof CONFIG_KEYS)[number]["path"];

export const CONFIG_KEY_PATHS: ReadonlySet<string> = new Set(CONFIG_KEYS.map((key) => key.path));
