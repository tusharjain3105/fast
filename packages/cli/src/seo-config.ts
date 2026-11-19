// PRD-127: the `seo` block of fast.config.ts, read once for the shells (fast dev, fast start,
// fast build), the client entry and the generated sitemap.xml and robots.txt.

import type { SeoConfig } from "../../core/src/router/seo";
import { absoluteUrl } from "../../core/src/router/seo";
import { readFillOrigin } from "./render-modes";

/** The block as the server uses it; null when fast.config.ts has no `seo`, which turns SEO off. */
export interface SiteSeo {
  config: SeoConfig;
  sitemap: boolean;
  robots: boolean;
}

/** Throws unless `image` is a root path such as "/og.png" or an http or https URL. */
export function checkSeoImage(image: unknown): void {
  const isPath = typeof image === "string" && image.startsWith("/") && !image.startsWith("//");
  if (isPath || (typeof image === "string" && absoluteUrl(image, undefined) !== undefined)) return;
  throw new Error(
    `fast.config.ts seo.image must be a path in public/, such as "/og.png", or an http or https URL, not ${JSON.stringify(image)}.`,
  );
}

/** The validated config's `seo` block with `server.origin`, or null without the block. */
export function readSeoConfig(config: Record<string, unknown> | undefined): SiteSeo | null {
  const seo = config?.seo;
  if (seo === undefined) return null;
  const description = (seo as { description?: unknown }).description;
  const image = (seo as { image?: unknown }).image;
  const sitemap = (seo as { sitemap?: unknown }).sitemap;
  const robots = (seo as { robots?: unknown }).robots;
  const origin = readFillOrigin(config?.server) ?? undefined;
  const result: SeoConfig = {};
  if (typeof description === "string") result.description = description;
  if (typeof image === "string") result.image = image;
  if (origin !== undefined) result.origin = origin;
  return { config: result, sitemap: sitemap !== false, robots: robots !== false };
}

/**
 * The client entry lines that hand the seo values to client navigation; none without a seo
 * block, so an app that does not use it ships nothing.
 */
export function seoConfigStatements(seo: SiteSeo | null): string[] {
  if (seo === null) return [];
  // `<` escaped: the dev boot script is inline, where a "</script>" in a value would end it.
  const json = JSON.stringify(seo.config).replace(/</g, "\\u003c");
  return [`import { setSeoConfig } from "@fast/core/client";`, `setSeoConfig(${json});`];
}

/** The origin create-fast writes until the app has its own. */
export const PLACEHOLDER_ORIGIN = "https://example.com";

/**
 * `fast build`'s reminders while create-fast's placeholders remain, each naming the key and
 * file; none without a seo block.
 */
export function seoPlaceholderWarnings(config: Record<string, unknown> | undefined): string[] {
  const seo = readSeoConfig(config);
  if (seo === null) return [];
  const warnings: string[] = [];
  if (Object.is(seo.config.origin, PLACEHOLDER_ORIGIN)) {
    warnings.push(
      `fast.config.ts server.origin is still the placeholder "${PLACEHOLDER_ORIGIN}": set it to your site's public URL.`,
    );
  }
  if (seo.config.description?.startsWith("TODO") === true) {
    warnings.push(
      'fast.config.ts seo.description still starts with "TODO": write one sentence about the app.',
    );
  }
  return warnings;
}
