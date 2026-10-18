// PRD-125: the document title's config keys, and the <title> tag every shell
// (fast dev, fast start, fast build) writes, so the three cannot disagree.

import { escapeHtml } from "../../core/src/dom/escape";
import { DEFAULT_TITLE, isTitleTemplate, type TitleConfig } from "../../core/src/router/title";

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
    const valid = Object.is(template, false) || isTitleTemplate(template);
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

/**
 * The client entry lines that hand the config's title keys to client navigation; none when
 * the config sets neither, so an app that does not use them ships nothing.
 */
export function titleConfigStatements(config: TitleConfig): string[] {
  if (config.title === undefined && config.titleTemplate === undefined) return [];
  // `<` escaped: the dev boot script is inline, where a "</script>" in a title would end it.
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return [`import { setTitleConfig } from "@fast/core/client";`, `setTitleConfig(${json});`];
}
