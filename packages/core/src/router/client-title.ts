// PRD-125: the browser's half of the title model. A client navigation resolves the title
// with the same resolveTitle() the server uses, from the modules the client entry registered.

import type { RouteParams } from "./match-path";
import type { RouteConfig } from "./routes";
import { DEFAULT_TITLE, resolveTitle, type TitleConfig } from "./title";

let titleConfig: TitleConfig = {};

/** fast.config.ts `title` and `titleTemplate`; the generated client entry sets them before the first render. */
export function setTitleConfig(config: TitleConfig): void {
  titleConfig = config;
}

/**
 * Sets `document.title` for a page the client just rendered. With nothing set anywhere it
 * is the config title or "Fast App", as a full load shows, never the previous page's.
 */
export function applyRouteTitle(route: RouteConfig, params: RouteParams, data: unknown): void {
  if (typeof document === "undefined") return;
  let title: string | undefined;
  try {
    title = resolveTitle({
      page: { title: route.title },
      layouts: route.layoutTitles ?? [],
      params,
      data,
      config: titleConfig,
    });
  } catch (error) {
    // A malformed template must not stop the navigation; the server reports it by file.
    console.error("[fast] the page title could not be resolved", error);
    return;
  }
  document.title = title ?? DEFAULT_TITLE;
}
