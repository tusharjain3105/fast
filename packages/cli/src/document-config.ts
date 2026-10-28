// PRD-126: `lang` and `viewport`, written into every shell (fast dev, fast start,
// fast build) by the same two helpers so the three cannot disagree. PRD-144 adds the
// preferences head script, first in <head>, and an ssr page's <html> attributes.

import { DEFAULT_LANG, DEFAULT_VIEWPORT } from "../../core/src/config/keys";
import { escapeAttr } from "../../core/src/dom/escape";
import { preferenceHead, preferenceHtmlAttributes } from "../../core/src/preferences/head";
import { type PreferenceSpec, readPreferenceSpecs } from "../../core/src/preferences/spec";
import { parseCookieHeader } from "../../core/src/server/cookie";
import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";

export interface DocumentConfig {
  /** `false` writes no `lang` attribute. */
  lang: string | false;
  /** `false` writes no viewport meta. */
  viewport: string | false;
  /** The declared preferences; empty without a `preferences` block. */
  preferences: readonly PreferenceSpec[];
  /** The colour-scheme meta and the marked head script; empty without preferences. */
  preferenceHead: string;
}

export const DEFAULT_DOCUMENT_CONFIG: DocumentConfig = {
  lang: DEFAULT_LANG,
  viewport: DEFAULT_VIEWPORT,
  preferences: [],
  preferenceHead: "",
};

/** `lang` and `viewport` from a validated fast.config.ts, with their defaults. */
export function readDocumentConfig(config: Record<string, unknown> | undefined): DocumentConfig {
  const lang = config?.lang;
  const viewport = config?.viewport;
  const preferences = readPreferenceSpecs(config?.preferences);
  return {
    preferences,
    preferenceHead: preferenceHead(preferences, _INLINE_MARK),
    lang:
      typeof lang === "string" || Object.is(lang, false) ? (lang as string | false) : DEFAULT_LANG,
    viewport:
      typeof viewport === "string" || Object.is(viewport, false)
        ? (viewport as string | false)
        : DEFAULT_VIEWPORT,
  };
}

/** The opening `<html>` tag, with `attributes` (each written with its leading space). */
export function htmlOpenTag(document: DocumentConfig, attributes = ""): string {
  return document.lang === false
    ? `<html${attributes}>`
    : `<html lang="${escapeAttr(document.lang)}"${attributes}>`;
}

/**
 * An ssr page's opening `<html>` tag: the preferences the request's cookies choose, applied
 * as the head script would, so the page is right with JavaScript off too.
 */
export function ssrHtmlOpenTag(
  document: DocumentConfig,
  cookieHeader: string | null,
  options: { styleAttributes: boolean },
): string {
  if (document.preferences.length === 0) return htmlOpenTag(document);
  const cookies = parseCookieHeader(cookieHeader ?? "");
  return htmlOpenTag(document, preferenceHtmlAttributes(document.preferences, cookies, options));
}

/** The viewport meta, or nothing when it is off. */
export function viewportTag(document: DocumentConfig): string {
  return document.viewport === false
    ? ""
    : `<meta name="viewport" content="${escapeAttr(document.viewport)}">`;
}
