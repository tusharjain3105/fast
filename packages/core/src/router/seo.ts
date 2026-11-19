// PRD-127: a page's description and social image, resolved like its title (PRD-125), and
// the head tags they become. Shared by the dev server, `fast start`, the build, nav
// partials and the client, so all of them agree. Values returned here are raw; the shell
// escapes them.

import { escapeAttr } from "../dom/escape";
import type { TitleContext } from "./route-type";

/** The SEO exports of a page or layout module. Typed loosely: they come from `import()`. */
export interface SeoModule {
  description?: unknown;
  image?: unknown;
}

/** The `seo` block of fast.config.ts, with `server.origin`, as the head tags need them. */
export interface SeoConfig {
  /** The default meta description. */
  description?: string;
  /** The default social image: a path in `public/` or an absolute URL. */
  image?: string;
  /** `server.origin`: what canonical, `og:url` and relative image paths are built on. */
  origin?: string;
}

/** A page's resolved values; `image` is already absolute. */
export interface PageSeo {
  description?: string;
  image?: string;
}

export interface ResolveSeoInput {
  page: SeoModule;
  /** Layout modules, outermost first, as `layoutChain()` lists them. */
  layouts: readonly SeoModule[];
  params: Record<string, unknown>;
  /** The loader result, passed to `description(params, { data })`. */
  data: unknown;
  config: SeoConfig;
}

function readValue(
  source: unknown,
  name: string,
  params: Record<string, unknown>,
  data: unknown,
): string | undefined {
  if (typeof source === "string") return source;
  if (typeof source !== "function") return undefined;
  try {
    const context: TitleContext<() => unknown> = { data: data as never };
    const result: unknown = (
      source as (params: Record<string, unknown>, context: TitleContext<() => unknown>) => unknown
    )(params, context);
    return typeof result === "string" ? result : undefined;
  } catch (error) {
    // A broken value must not take the page down; the next level still gives it one.
    console.error(`[fast] a ${name} function threw, falling back to the next ${name}`, error);
    return undefined;
  }
}

function firstValue(input: ResolveSeoInput, name: keyof SeoModule): string | undefined {
  const { page, layouts, params, data } = input;
  let value = readValue(page[name], name, params, data);
  for (let i = layouts.length - 1; value === undefined && i >= 0; i--) {
    value = readValue(layouts[i]?.[name], name, params, data);
  }
  return value ?? input.config[name];
}

/**
 * `value` as an absolute http or https URL: a path is resolved against `origin`. Undefined
 * for anything else (`javascript:`, `data:`), or for a path when there is no origin.
 */
export function absoluteUrl(value: string, origin: string | undefined): string | undefined {
  let url: URL;
  try {
    url = origin === undefined ? new URL(value) : new URL(value, `${origin}/`);
  } catch {
    return undefined;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
}

/**
 * The page's description and image. Precedence, as for titles: the page's export, the
 * nearest layout's, then the config default. The image is made absolute against the origin.
 */
export function resolveSeo(input: ResolveSeoInput): PageSeo {
  const description = firstValue(input, "description");
  const rawImage = firstValue(input, "image");
  const image = rawImage === undefined ? undefined : absoluteUrl(rawImage, input.config.origin);
  return { description, image };
}

/** Everything one page's head tags say. */
export interface SeoHead extends PageSeo {
  /** The document title, as `<title>` shows it. */
  title: string;
  /** The page's absolute URL, for canonical and `og:url`; undefined without an origin. */
  url?: string;
}

/** One head tag: `<meta name|property="key" content>` or `<link rel="key" href>`. */
export interface SeoTag {
  element: "meta" | "link";
  attribute: "name" | "property" | "rel";
  key: string;
  /** Undefined: the tag is left out. */
  value: string | undefined;
}

/**
 * The page's absolute URL: `pathname` (no query) on the origin, without a trailing slash
 * other than the root's, as the route table and sitemap.xml write the path.
 */
export function canonicalUrl(pathname: string, origin: string | undefined): string | undefined {
  if (origin === undefined) return undefined;
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return absoluteUrl(path, origin);
}

/** The tags in the order the shell writes them. */
export function seoTags(head: SeoHead): SeoTag[] {
  const meta = (
    attribute: "name" | "property",
    key: string,
    value: string | undefined,
  ): SeoTag => ({
    element: "meta",
    attribute,
    key,
    value,
  });
  return [
    meta("name", "description", head.description),
    { element: "link", attribute: "rel", key: "canonical", value: head.url },
    meta("property", "og:title", head.title),
    meta("property", "og:description", head.description),
    meta("property", "og:url", head.url),
    meta("property", "og:image", head.image),
    meta("property", "og:type", "website"),
    meta("name", "twitter:card", head.image === undefined ? "summary" : "summary_large_image"),
  ];
}

/** The tags as shell markup, each on its own line; a tag with no value is left out. */
export function seoHeadHtml(head: SeoHead): string {
  let html = "";
  for (const tag of seoTags(head)) {
    if (tag.value === undefined) continue;
    const valueAttribute = tag.element === "link" ? "href" : "content";
    html += `\n    <${tag.element} ${tag.attribute}="${escapeAttr(tag.key)}" ${valueAttribute}="${escapeAttr(tag.value)}">`;
  }
  return html;
}
