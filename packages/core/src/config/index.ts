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
}

/** Fast Studio, as an object. */
export interface FastStudioConfig {
  /**
   * Where `fast dev` mounts Studio.
   *
   * Default: "/__studio"
   */
  path?: string;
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
 * The default export of fast.config.ts. Write it with `defineConfig` for completion and a type
 * check; an unknown key is also refused when Fast loads the file.
 *
 * ```ts
 * import { defineConfig } from "@fast/core/config";
 *
 * export default defineConfig({ title: "My App", lang: "en" });
 * ```
 */
export interface FastConfig {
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
   * Icon components from Iconify sets and SVG files.
   *
   * Default: each field's default
   */
  icons?: FastIconsConfig;
}

/** Returns `config` as it is. It exists for the type: completion and a check of every key. */
export function defineConfig(config: FastConfig): FastConfig {
  return config;
}
