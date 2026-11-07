// PRD-128: the `app` block of fast.config.ts, the manifest.webmanifest generated from it, and
// the manifest, theme color and icon tags every shell carries.

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { escapeAttr } from "../../core/src/dom/escape";
import { resolvePublicDir } from "./public-dir";

export const MANIFEST_PATH = "/manifest.webmanifest";

export interface AppIcons {
  svg?: string;
  png192?: string;
  png512?: string;
  apple?: string;
}

/** The block as the server uses it; null when fast.config.ts has no `app`, which turns it off. */
export interface SiteApp {
  name?: string;
  shortName?: string;
  themeColor?: string;
  backgroundColor?: string;
  icons: AppIcons;
}

type IconKey = keyof AppIcons;

const ICON_KEYS: readonly IconKey[] = ["svg", "png192", "png512", "apple"];

const ICON_EXAMPLE: Record<IconKey, string> = {
  svg: "/icon.svg",
  png192: "/icon-192.png",
  png512: "/icon-512.png",
  apple: "/apple-touch-icon.png",
};

const NAMED_COLORS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue " +
    "blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk " +
    "crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki " +
    "darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
    "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue " +
    "dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite " +
    "gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki " +
    "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
    "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen " +
    "lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen " +
    "magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
    "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream " +
    "mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
    "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum " +
    "powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
    "seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen " +
    "steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow " +
    "yellowgreen transparent"
  ).split(" "),
);

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// The arguments hold numbers, units, `none`, a color space name and separators, never a
// quote, a semicolon, a newline or a nested call, so a value cannot carry anything but a
// color. At least one digit: `rgb()` or `rgb(--x)` names no color.
const FUNCTION_COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(([a-z0-9.%+\- ,/]*)\)$/i;

function isFunctionColor(value: string): boolean {
  const args = FUNCTION_COLOR.exec(value)?.[1];
  return args !== undefined && /\d/.test(args);
}

/** True for a hex color, a named color or a color function such as `rgb()` or `oklch()`. */
export function isCssColor(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return HEX_COLOR.test(value) || isFunctionColor(value) || NAMED_COLORS.has(value.toLowerCase());
}

/** Throws unless `value` is a CSS color, naming `key`. */
export function checkAppColor(key: string, value: unknown): void {
  if (isCssColor(value)) return;
  throw new Error(
    `fast.config.ts ${key} must be a CSS color, such as "#0f172a", not ${JSON.stringify(value)}.`,
  );
}

// URL-safe characters only, so the path is the same in an href, the manifest and on disk.
const PATH_SEGMENT = /^[A-Za-z0-9_~@+-][A-Za-z0-9._~@+-]*$/;

function isPublicPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/")) return false;
  // A leading dot would be `.`, `..` or a hidden file, which the public folder never serves.
  return value
    .slice(1)
    .split("/")
    .every((segment) => PATH_SEGMENT.test(segment));
}

/**
 * Throws unless `value` is a root path inside `public/`, such as "/icon.svg", with the file
 * type `key` takes: never a URL, a scheme, `..` or a hidden name.
 */
export function checkAppIcon(key: IconKey, value: unknown): void {
  if (!isPublicPath(value)) {
    throw new Error(
      `fast.config.ts app.icons.${key} must be a path in public/, such as "${ICON_EXAMPLE[key]}", not ${JSON.stringify(value)}.`,
    );
  }
  const extension = key === "svg" ? ".svg" : ".png";
  if (!value.toLowerCase().endsWith(extension)) {
    throw new Error(
      `fast.config.ts app.icons.${key} must be a ${extension} file, not ${JSON.stringify(value)}.`,
    );
  }
}

/** The per-key checks the validator runs for the `app` block. */
export const APP_VALUE_CHECKS: Record<string, (value: unknown) => void> = {
  "app.themeColor": (value) => checkAppColor("app.themeColor", value),
  "app.backgroundColor": (value) => checkAppColor("app.backgroundColor", value),
  ...Object.fromEntries(
    ICON_KEYS.map((key) => [`app.icons.${key}`, (value: unknown) => checkAppIcon(key, value)]),
  ),
};

/** The validated config's `app` block, or null without it. */
export function readAppConfig(config: Record<string, unknown> | undefined): SiteApp | null {
  const app = config?.app;
  if (app === undefined) return null;
  const name = (app as { name?: unknown }).name;
  const shortName = (app as { shortName?: unknown }).shortName;
  const themeColor = (app as { themeColor?: unknown }).themeColor;
  const backgroundColor = (app as { backgroundColor?: unknown }).backgroundColor;
  const appIcons = (app as { icons?: unknown }).icons ?? {};
  const svg = (appIcons as { svg?: unknown }).svg;
  const png192 = (appIcons as { png192?: unknown }).png192;
  const png512 = (appIcons as { png512?: unknown }).png512;
  const apple = (appIcons as { apple?: unknown }).apple;
  const result: SiteApp = { icons: {} };
  const title = config?.title;
  const fullName = typeof name === "string" ? name : typeof title === "string" ? title : undefined;
  if (fullName !== undefined) result.name = fullName;
  const short = typeof shortName === "string" ? shortName : fullName;
  if (short !== undefined) result.shortName = short;
  if (typeof themeColor === "string") result.themeColor = themeColor;
  if (typeof backgroundColor === "string") result.backgroundColor = backgroundColor;
  if (typeof svg === "string") result.icons.svg = svg;
  if (typeof png192 === "string") result.icons.png192 = png192;
  if (typeof png512 === "string") result.icons.png512 = png512;
  if (typeof apple === "string") result.icons.apple = apple;
  return result;
}

function invalidConfig(message: string): Error {
  const error = new Error(message);
  // The name isInvalidConfig() recognises, so callers stop as they do for any bad key.
  error.name = "FastConfigError";
  return error;
}

/**
 * Throws, naming the key and the path, unless each listed icon is a file in the public
 * folder. Run where the app's sources are: `fast dev` and `fast build`.
 */
export function checkAppIconFiles(
  config: Record<string, unknown> | undefined,
  projectPath: string,
): void {
  const app = readAppConfig(config);
  if (app === null) return;
  const listed = ICON_KEYS.filter((key) => app.icons[key] !== undefined);
  if (listed.length === 0) return;
  const publicFolder = resolvePublicDir(projectPath, config?.publicDir);
  for (const key of listed) {
    const path = app.icons[key] as string;
    if (publicFolder === null) {
      throw invalidConfig(
        `fast.config.ts app.icons.${key} names "${path}", but publicDir is false, so there is no public folder to serve it from.`,
      );
    }
    const where = iconFileProblem(publicFolder, path);
    if (where === null) continue;
    const folder = `${relative(projectPath, publicFolder)}/`;
    throw invalidConfig(
      where === "outside"
        ? `fast.config.ts app.icons.${key} names "${path}", which links outside ${folder}.`
        : `fast.config.ts app.icons.${key} names "${path}", which is not a file in ${folder}.`,
    );
  }
}

/**
 * Null when the public folder serves `path`: each segment spelled exactly so (a macOS disk
 * would find `/icon.svg` as `Icon.svg`, which serving refuses), a file, and inside the folder
 * once links are resolved.
 */
function iconFileProblem(publicFolder: string, path: string): "missing" | "outside" | null {
  let dir = publicFolder;
  for (const segment of path.slice(1).split("/")) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return "missing";
    }
    if (!names.includes(segment)) return "missing";
    dir = join(dir, segment);
  }
  if (!existsSync(dir) || !statSync(dir).isFile()) return "missing";
  const root = realpathSync(publicFolder);
  const real = realpathSync(dir);
  return real.startsWith(`${root}${sep}`) ? null : "outside";
}

/** The manifest document, JSON-encoded. */
export function manifestJson(app: SiteApp): string {
  const icons: { src: string; sizes: string; type: string }[] = [];
  if (app.icons.svg !== undefined) {
    icons.push({ src: app.icons.svg, sizes: "any", type: "image/svg+xml" });
  }
  if (app.icons.png192 !== undefined) {
    icons.push({ src: app.icons.png192, sizes: "192x192", type: "image/png" });
  }
  if (app.icons.png512 !== undefined) {
    icons.push({ src: app.icons.png512, sizes: "512x512", type: "image/png" });
  }
  const manifest: Record<string, unknown> = {};
  if (app.name !== undefined) manifest.name = app.name;
  if (app.shortName !== undefined) manifest.short_name = app.shortName;
  manifest.start_url = "/";
  manifest.display = "standalone";
  if (app.backgroundColor !== undefined) manifest.background_color = app.backgroundColor;
  if (app.themeColor !== undefined) manifest.theme_color = app.themeColor;
  if (icons.length > 0) manifest.icons = icons;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** The shell's tags; empty without an app block, so an app without one ships what it did. */
export function appHeadTags(app: SiteApp | null): string {
  if (app === null) return "";
  let html = `\n    <link rel="manifest" href="${MANIFEST_PATH}">`;
  if (app.themeColor !== undefined) {
    html += `\n    <meta name="theme-color" content="${escapeAttr(app.themeColor)}">`;
  }
  if (app.icons.svg !== undefined) {
    html += `\n    <link rel="icon" href="${escapeAttr(app.icons.svg)}" type="image/svg+xml">`;
  }
  if (app.icons.apple !== undefined) {
    html += `\n    <link rel="apple-touch-icon" href="${escapeAttr(app.icons.apple)}">`;
  }
  return html;
}

/** Whether to generate the manifest, given the public folder and the route table. */
export function planManifest(options: {
  publicDir: string | null;
  /** How the public folder is named in a notice. */
  publicName: string;
  routeAt: (path: string) => boolean;
}): { generate: boolean; overridden: string | null } {
  const inPublic =
    options.publicDir !== null && existsSync(join(options.publicDir, MANIFEST_PATH.slice(1)));
  if (inPublic) return { generate: false, overridden: `${options.publicName}${MANIFEST_PATH}` };
  return { generate: !options.routeAt(MANIFEST_PATH), overridden: null };
}
