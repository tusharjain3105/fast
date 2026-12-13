export type ResponseFormat = "html" | "markdown" | "not-found";

export interface FormatOptions {
  /** `false` when fast.config.ts sets `markdown: false`: no .md URL, no Accept branch. */
  enabled: boolean;
  /** Whether the page at this path is backed by a markdown file. Asked only when it matters. */
  hasTwin: (pathname: string) => boolean;
}

export interface FormatDecision {
  format: ResponseFormat;
  /**
   * The page the request is about: the path without its `.md` suffix when the suffix was
   * read, the path as asked otherwise.
   */
  pathname: string;
}

const SUFFIX = ".md";

interface AcceptRange {
  type: string;
  q: number;
  index: number;
}

function parseAccept(accept: string): AcceptRange[] {
  const ranges: AcceptRange[] = [];
  for (const [index, part] of accept.split(",").entries()) {
    const [rawType = "", ...params] = part.split(";");
    const type = rawType.trim().toLowerCase();
    if (type === "") continue;
    let q = 1;
    for (const param of params) {
      const [name = "", value = ""] = param.split("=");
      if (name.trim().toLowerCase() !== "q") continue;
      // A malformed weight is not a request for anything: NaN fails every comparison below.
      q = /^\s*(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/.test(value) ? Number(value) : Number.NaN;
    }
    ranges.push({ type, q, index });
  }
  return ranges;
}

/** The range that decides `type`: the most specific of an exact one, `text/*` and `*` slash `*`. */
function rangeFor(ranges: readonly AcceptRange[], type: string): AcceptRange | undefined {
  const group = `${type.slice(0, type.indexOf("/"))}/*`;
  for (const wanted of [type, group, "*/*"]) {
    const found = ranges.find((range) => Object.is(range.type, wanted));
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Whether `Accept` ranks text/markdown above text/html. Markdown has to be named: `*` slash `*`
 * and `text/*` never pick it. On equal weight the range listed first wins, so a bare `*` slash
 * `*` stays html and `text/markdown, *` slash `*` is markdown.
 */
function prefersMarkdown(accept: string): boolean {
  const ranges = parseAccept(accept);
  const markdown = ranges.find((range) => Object.is(range.type, "text/markdown"));
  if (markdown === undefined || !(markdown.q > 0)) return false;
  const html = rangeFor(ranges, "text/html");
  if (html === undefined || !(html.q > 0)) return true;
  if (markdown.q !== html.q) return markdown.q > html.q;
  return markdown.index < html.index;
}

/**
 * Decides which representation of a page a request gets, before getRequestType splits html
 * from api. Two triggers:
 *
 *   - a `.md` suffix on the path: `/docs/intro.md` is the markdown of `/docs/intro`. It works
 *     for a browser navigation too, since typing the URL is an explicit ask;
 *   - `Accept: text/markdown`, ranked above text/html by q-value. A browser navigation (its
 *     `Sec-Fetch-Dest: document`) never gets markdown from Accept alone, as a browser that
 *     lists it among many types did not ask for a document of that kind. A Fast navigation
 *     (X-Fast-Nav) is a partial request and is left to getRequestType.
 *
 * A page with no markdown twin answers its `.md` URL "not-found" and falls back to html on
 * Accept. `enabled: false` reads neither trigger and never looks a twin up.
 */
export function negotiateFormat(
  pathname: string,
  headers: Headers,
  options: FormatOptions,
): FormatDecision {
  const html: FormatDecision = { format: "html", pathname };
  if (!options.enabled) return html;

  if (
    pathname.length > SUFFIX.length + 1 &&
    pathname.endsWith(SUFFIX) &&
    !pathname.endsWith(`/${SUFFIX}`)
  ) {
    const page = pathname.slice(0, -SUFFIX.length);
    return { format: options.hasTwin(page) ? "markdown" : "not-found", pathname: page };
  }

  const accept = headers.get("accept");
  if (accept === null || !accept.toLowerCase().includes("text/markdown")) return html;
  if (Object.is(headers.get("x-fast-nav"), "1")) return html;
  if (Object.is(headers.get("sec-fetch-dest"), "document")) return html;
  if (!prefersMarkdown(accept) || !options.hasTwin(pathname)) return html;
  return { format: "markdown", pathname };
}
