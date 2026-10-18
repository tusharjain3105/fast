// PRD-125: the document title's config keys, and the <title> tag every shell
// (fast dev, fast start, fast build) writes, so the three cannot disagree.

import { escapeHtml } from "../../core/src/dom/escape";
import type { TitleConfig } from "../../core/src/router/title";

const DEFAULT_TITLE = "Fast App";

function shown(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

/**
 * `title` and `titleTemplate` from fast.config.ts, checked. Throws a message
 * naming the field for a bad value, so the command stops at config load.
 */
export function readTitleConfig(config: Record<string, unknown> | undefined): TitleConfig {
  const result: TitleConfig = {};
  const title = config?.title;
  if (title !== undefined) {
    if (typeof title !== "string") {
      throw new Error(`fast.config.ts title must be a string, not ${shown(title)}.`);
    }
    result.title = title;
  }
  const template = config?.titleTemplate;
  if (template !== undefined) {
    const valid =
      Object.is(template, false) ||
      (typeof template === "string" && template.split("%s").length === 2);
    if (!valid) {
      throw new Error(
        `fast.config.ts titleTemplate must be a string containing exactly one "%s", or false, not ${shown(template)}.`,
      );
    }
    result.titleTemplate = template as string | false;
  }
  return result;
}

/** The shell's `<title>` for a resolved raw title; "Fast App" when there is none. */
export function titleTag(title: string | undefined): string {
  return `<title>${escapeHtml(title ?? DEFAULT_TITLE)}</title>`;
}
