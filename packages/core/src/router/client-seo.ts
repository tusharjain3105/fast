// PRD-127: the browser's half of the SEO tags. A client navigation resolves them with the
// same resolveSeo() the server uses, and a server navigation takes what its partial sends.

import type { RouteParams } from "./match-path";
import type { MatchedRoute } from "./routes";
import {
  canonicalUrl,
  type PageSeo,
  resolveSeo,
  type SeoConfig,
  type SeoHead,
  seoTags,
} from "./seo";

// Null until the client entry hands over the seo block: an app without one keeps its head.
let seoConfig: SeoConfig | null = null;

/** fast.config.ts `seo` values and `server.origin`; the generated client entry sets them. */
export function setSeoConfig(config: SeoConfig): void {
  seoConfig = config;
}

/** Test-only: back to an app with no seo block. */
export function _clearSeoConfig(): void {
  seoConfig = null;
}

function writeHead(head: SeoHead): void {
  for (const tag of seoTags(head)) {
    const valueAttribute = tag.element === "link" ? "href" : "content";
    const existing = document.head.querySelector(`${tag.element}[${tag.attribute}="${tag.key}"]`);
    if (tag.value === undefined) {
      existing?.remove();
      continue;
    }
    if (existing !== null) {
      existing.setAttribute(valueAttribute, tag.value);
      continue;
    }
    const el = document.createElement(tag.element);
    el.setAttribute(tag.attribute, tag.key);
    el.setAttribute(valueAttribute, tag.value);
    document.head.appendChild(el);
  }
}

function applyHead(seo: PageSeo): void {
  if (seoConfig === null || typeof document === "undefined") return;
  const origin = seoConfig.origin;
  writeHead({
    title: document.title,
    description: seo.description,
    image: seo.image,
    url: typeof location === "undefined" ? undefined : canonicalUrl(location.pathname, origin),
  });
}

/** After the title is set for a page the client rendered: its description and Open Graph tags. */
export function applyRouteSeo(route: MatchedRoute, params: RouteParams, data: unknown): void {
  if (seoConfig === null) return;
  applyHead(
    resolveSeo({
      page: { description: route.description, image: route.image },
      layouts: route.layoutTitles ?? [],
      params,
      data,
      config: seoConfig,
    }),
  );
}

/** A server navigation: the values its partial carries, already resolved by the server. */
export function applyPartialSeo(head: { description?: unknown; image?: unknown }): void {
  if (seoConfig === null) return;
  const description = typeof head.description === "string" ? head.description : undefined;
  // Checked again: the head is data from the network, and only http(s) is ever written.
  const image =
    typeof head.image === "string" && /^https?:\/\//i.test(head.image) ? head.image : undefined;
  applyHead({ description, image });
}
