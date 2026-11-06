// PRD-127: sitemap.xml and robots.txt, generated from the route table and each dynamic
// page's params(). `fast build` writes them beside the public files, so `fast start` serves
// them as it serves those; `fast dev` builds them per request.

import { existsSync } from "node:fs";
import { join } from "node:path";

import { absoluteUrl } from "../../core/src/router/seo";

export const SITEMAP_PATH = "/sitemap.xml";
export const ROBOTS_PATH = "/robots.txt";
/** The most URLs one sitemap file may list (sitemaps.org); a sitemap index is not written. */
export const SITEMAP_LIMIT = 50_000;

/** A page route and a way to load its module, for its `params` and `sitemap` exports. */
export interface SitemapPage {
  path: string;
  load: () => Promise<Record<string, unknown>>;
}

function isDynamic(pattern: string): boolean {
  return pattern.split("/").some((segment) => segment.startsWith(":") || segment.startsWith("*"));
}

function isBadSegment(value: string): boolean {
  return value === "" || value === "." || value === ".." || value.includes("/");
}

/**
 * The first param value that cannot be one URL segment: empty, `.`, `..` or holding a `/`
 * (a catch-all part by part). Such a value would name another page's URL, or its file.
 */
export function badParam(
  pattern: string,
  params: Record<string, unknown>,
): { name: string; value: string } | null {
  for (const segment of pattern.split("/")) {
    if (!segment.startsWith(":") && !segment.startsWith("*")) continue;
    const name = segment.slice(1) || "slug";
    const value = params[name];
    const parts = Array.isArray(value) ? (value.length === 0 ? [""] : value) : [value];
    for (const part of parts) {
      if (typeof part !== "string" && typeof part !== "number") continue;
      if (isBadSegment(String(part))) return { name, value: String(part) };
    }
  }
  return null;
}

/** `pattern` with `params` filled in and encoded; null when a param is missing or bad. */
export function fillPath(pattern: string, params: Record<string, unknown>): string | null {
  if (badParam(pattern, params) !== null) return null;
  const parts: string[] = [];
  for (const segment of pattern.split("/")) {
    if (!segment.startsWith(":") && !segment.startsWith("*")) {
      parts.push(segment);
      continue;
    }
    const name = segment.slice(1) || "slug";
    const value = params[name];
    if (Array.isArray(value) && value.length > 0) {
      parts.push(value.map((part) => encodeURIComponent(String(part))).join("/"));
    } else if (typeof value === "string" || typeof value === "number") {
      parts.push(encodeURIComponent(String(value)));
    } else {
      return null;
    }
  }
  return parts.join("/") || "/";
}

/**
 * The paths the sitemap lists, in route order: every static page, and each `params()` set
 * of a dynamic page. A dynamic page with no `params()`, or a page exporting
 * `sitemap = false`, is left out.
 */
export async function sitemapPaths(
  pages: readonly SitemapPage[],
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<string[]> {
  const paths: string[] = [];
  for (const page of pages) {
    let mod: Record<string, unknown>;
    try {
      mod = await page.load();
    } catch (error) {
      // One broken page must not cost the whole sitemap; rendering it reports the error.
      console.error(`[seo] ${page.path} is left out of sitemap.xml: it failed to load`, error);
      continue;
    }
    if (Object.is(mod.sitemap, false)) continue;
    if (!isDynamic(page.path)) {
      paths.push(page.path);
      continue;
    }
    if (typeof mod.params !== "function") continue;
    let sets: unknown;
    try {
      sets = await (mod.params as () => unknown)();
    } catch (error) {
      // The rest of the sitemap still stands; the page is only missing from it.
      const reason = error instanceof Error ? error.message : String(error);
      warn(`[seo] ${page.path} is left out of sitemap.xml: its params() threw: ${reason}`);
      continue;
    }
    if (!Array.isArray(sets)) continue;
    let refused = false;
    for (const set of sets) {
      if (typeof set !== "object" || set === null) continue;
      const bad = badParam(page.path, set as Record<string, unknown>);
      if (bad !== null) {
        if (!refused) {
          warn(
            `[seo] ${page.path}: params() gave ${bad.name} = ${JSON.stringify(bad.value)}, which is not a URL segment; left out of sitemap.xml`,
          );
        }
        refused = true;
        continue;
      }
      const filled = fillPath(page.path, set as Record<string, unknown>);
      if (filled !== null) paths.push(filled);
    }
  }
  const unique = [...new Set(paths)];
  if (unique.length <= SITEMAP_LIMIT) return unique;
  warn(
    `[seo] sitemap.xml lists the first ${SITEMAP_LIMIT.toLocaleString("en-US")} of ${unique.length.toLocaleString("en-US")} URLs, the most one sitemap file may hold.`,
  );
  return unique.slice(0, SITEMAP_LIMIT);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The sitemap document: each path made absolute against `origin`, XML-escaped. */
export function sitemapXml(paths: readonly string[], origin: string): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  lines.push('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  for (const path of paths) {
    const url = absoluteUrl(path, origin);
    if (url !== undefined) lines.push(`  <url><loc>${escapeXml(url)}</loc></url>`);
  }
  lines.push("</urlset>", "");
  return lines.join("\n");
}

/** robots.txt: every crawler allowed, and the sitemap named when there is one. */
export function robotsTxt(sitemapUrl: string | undefined): string {
  const lines = ["User-agent: *", "Allow: /"];
  if (sitemapUrl !== undefined) lines.push(`Sitemap: ${sitemapUrl}`);
  return `${lines.join("\n")}\n`;
}

/** What to generate for one app, given its seo switches, origin and public folder. */
export interface SeoFilesPlan {
  /** Generate sitemap.xml: on, an origin to make URLs absolute, and no public file. */
  sitemap: boolean;
  robots: boolean;
  /** The Sitemap line robots.txt carries: a generated or hand-written sitemap, on the origin. */
  sitemapUrl: string | undefined;
  /** The public files that win over a generated one, as `public/robots.txt`. */
  overridden: string[];
}

export function planSeoFiles(options: {
  sitemap: boolean;
  robots: boolean;
  origin: string | undefined;
  /** The folder public files are served from; null when there is none. */
  publicDir: string | null;
  /** How the public folder is named in a notice. */
  publicName: string;
  /** True when a route answers the path, which then wins too. */
  routeAt: (path: string) => boolean;
}): SeoFilesPlan {
  const inPublic = (path: string): boolean =>
    options.publicDir !== null && existsSync(join(options.publicDir, path.slice(1)));
  const overridden: string[] = [];
  const claimed = (path: string, on: boolean): boolean => {
    if (!on) return true;
    if (inPublic(path)) {
      overridden.push(`${options.publicName}${path}`);
      return true;
    }
    return options.routeAt(path);
  };
  const sitemapClaimed = claimed(SITEMAP_PATH, options.sitemap);
  const robotsClaimed = claimed(ROBOTS_PATH, options.robots);
  const sitemap = !sitemapClaimed && options.origin !== undefined;
  const sitemapServed = sitemap || inPublic(SITEMAP_PATH);
  return {
    sitemap,
    robots: !robotsClaimed,
    sitemapUrl:
      sitemapServed && options.origin !== undefined
        ? absoluteUrl(SITEMAP_PATH, options.origin)
        : undefined,
    overridden,
  };
}
