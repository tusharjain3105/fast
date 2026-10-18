// PRD-126: `lang` and `viewport`, written into every shell (fast dev, fast start,
// fast build) by the same two helpers so the three cannot disagree.

import { DEFAULT_LANG, DEFAULT_VIEWPORT } from "../../core/src/config/keys";
import { escapeAttr } from "../../core/src/dom/escape";

export interface DocumentConfig {
  /** `false` writes no `lang` attribute. */
  lang: string | false;
  /** `false` writes no viewport meta. */
  viewport: string | false;
}

export const DEFAULT_DOCUMENT_CONFIG: DocumentConfig = {
  lang: DEFAULT_LANG,
  viewport: DEFAULT_VIEWPORT,
};

/** `lang` and `viewport` from a validated fast.config.ts, with their defaults. */
export function readDocumentConfig(config: Record<string, unknown> | undefined): DocumentConfig {
  const lang = config?.lang;
  const viewport = config?.viewport;
  return {
    lang:
      typeof lang === "string" || Object.is(lang, false) ? (lang as string | false) : DEFAULT_LANG,
    viewport:
      typeof viewport === "string" || Object.is(viewport, false)
        ? (viewport as string | false)
        : DEFAULT_VIEWPORT,
  };
}

/** The opening `<html>` tag. */
export function htmlOpenTag(document: DocumentConfig): string {
  return document.lang === false ? "<html>" : `<html lang="${escapeAttr(document.lang)}">`;
}

/** The viewport meta, or nothing when it is off. */
export function viewportTag(document: DocumentConfig): string {
  return document.viewport === false
    ? ""
    : `<meta name="viewport" content="${escapeAttr(document.viewport)}">`;
}
