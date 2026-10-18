// The one answer to "what is this page's document title" (PRD-125), meant for the
// dev server, `fast start`, the build, nav partials and the client. Escaping is the
// shell's job, so the string returned here is raw text.

import type { TitleContext } from "./route-type";

/** The title-related exports of a page or layout module. Typed loosely: they come from `import()`. */
export interface TitleModule {
  title?: unknown;
  titleTemplate?: unknown;
  /** The module's file, app-relative, so a bad `titleTemplate` error can name it. */
  file?: string;
}

/** What every shell and client navigation shows when nothing sets a title. */
export const DEFAULT_TITLE = "Fast App";

export interface TitleConfig {
  /** The fallback when no page or layout sets a title. Never run through a template. */
  title?: string;
  /** The outermost template, or `false` to turn templating off app-wide. */
  titleTemplate?: string | false;
}

export interface ResolveTitleInput {
  page: TitleModule;
  /** Layout modules, outermost first, as `layoutChain()` lists them. */
  layouts: readonly TitleModule[];
  params: Record<string, unknown>;
  /** The loader result, passed to `title(params, { data })`. */
  data: unknown;
  config?: TitleConfig;
}

/**
 * `T` when it is a literal holding exactly one `%s`, otherwise `never`, so a
 * wrongly shaped literal fails to compile where this guards a value.
 */
export type TitleTemplateFor<T extends string> = T extends `${string}%s${string}%s${string}`
  ? never
  : T extends `${string}%s${string}`
    ? T
    : never;

/** True for a string holding exactly one `%s`, the only shape a `titleTemplate` may take. */
export function isTitleTemplate(template: unknown): template is string {
  return typeof template === "string" && template.split("%s").length === 2;
}

/** Throws naming `field` unless `template` holds exactly one `%s`. */
export function assertTitleTemplate(template: unknown, field: string): asserts template is string {
  if (isTitleTemplate(template)) return;
  throw new Error(
    `${field} must be a string containing exactly one "%s" (got ${JSON.stringify(template)})`,
  );
}

function readTitle(
  source: unknown,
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
    // A broken title must not take the page down; the next level still gives it one.
    console.error("[fast] a title function threw, falling back to the next title", error);
    return undefined;
  }
}

function applyTemplate(template: string, title: string): string {
  // A replacer function, so `$&` and friends in a title are inserted literally.
  return template.replace("%s", () => title);
}

/**
 * The final document title, or `undefined` when nothing sets one (the caller keeps
 * its own default). Precedence: page `title`, nearest layout `title`, config `title`.
 * Layout `titleTemplate`s wrap inner to outer, then the config template; the config
 * `title` fallback is never templated, and `titleTemplate: false` in config switches
 * every template off.
 */
export function resolveTitle(input: ResolveTitleInput): string | undefined {
  const { page, layouts, params, data, config } = input;
  const configTitle = config?.title;
  const hasTemplate =
    config?.titleTemplate !== undefined || layouts.some((l) => l.titleTemplate !== undefined);
  const hasTitle =
    page.title !== undefined ||
    configTitle !== undefined ||
    layouts.some((l) => l.title !== undefined);
  if (!hasTitle && !hasTemplate) return undefined;

  let title = readTitle(page.title, params, data);
  for (let i = layouts.length - 1; title === undefined && i >= 0; i--) {
    title = readTitle(layouts[i]?.title, params, data);
  }
  if (title === undefined) return configTitle;

  if (config?.titleTemplate === false) return title;
  for (let i = layouts.length - 1; i >= 0; i--) {
    const layout = layouts[i];
    const template = layout?.titleTemplate;
    if (template === undefined) continue;
    assertTitleTemplate(template, `${layout?.file ?? "layout"} titleTemplate`);
    title = applyTemplate(template, title);
  }
  const outer = config?.titleTemplate;
  if (outer === undefined) return title;
  assertTitleTemplate(outer, "config titleTemplate");
  return applyTemplate(outer, title);
}
