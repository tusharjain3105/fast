// PRD-165: serving a .md route as markdown. The decision is core's negotiateFormat; this is
// the part that needs the server: the switch, the response, the request the guards see.

import { relative } from "node:path";

/** The directory under `.fast/dist` where `fast build` keeps each .md route, as written. */
export const MARKDOWN_DIST_DIR = "markdown";

/** `markdown` in fast.config.ts: on unless set to false. */
export function readMarkdownSwitch(markdown: unknown): boolean {
  if (markdown === undefined) return true;
  if (Object.is(markdown, false)) return false;
  throw new Error(`fast.config.ts markdown must be false, not ${JSON.stringify(markdown)}.`);
}

export function isMarkdownRouteFile(filePath: string): boolean {
  return filePath.endsWith(".md");
}

/** A route file's place under `.fast/dist/markdown`, the same as under the project. */
export function markdownDistName(projectPath: string, absoluteFile: string): string {
  return relative(projectPath, absoluteFile).split("\\").join("/");
}

/**
 * The file's text as the response. Sent as written, front matter included: the file is the
 * answer. `text/markdown` with an explicit charset, as an agent reads it without sniffing.
 */
export function markdownResponse(source: string): Response {
  return new Response(source, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" },
  });
}

/**
 * `response` with Accept added to its Vary, for a page that has a markdown twin: one URL, two
 * bodies, so a shared cache has to key on Accept. Idempotent, since a cached page hands back
 * the same Response; a response whose headers are fixed is copied.
 */
export function varyAccept(response: Response): Response {
  const vary = response.headers.get("vary") ?? "";
  const varied = vary.split(",").map((name) => name.trim().toLowerCase());
  if (varied.includes("accept") || varied.includes("*")) return response;
  const value = vary.trim() === "" ? "Accept" : `${vary}, Accept`;
  try {
    response.headers.set("Vary", value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set("Vary", value);
    return copy;
  }
}

/**
 * The request for the page a .md URL stands for, so the middleware chain, which covers by
 * pathname (a group middleware by the page's exact URL), sees the page's own URL: a guard on
 * /private/plan cannot be walked around by asking for /private/plan.md.
 */
export function pageRequest(request: Request, url: URL, pathname: string): Request {
  const target = new URL(url);
  target.pathname = pathname;
  return new Request(target, request);
}
