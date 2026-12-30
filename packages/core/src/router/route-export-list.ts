// The single list of exports Fast reads from a route file. The `Route` type, the
// unknown-export warning and the docs table are checked against it, so they cannot drift.

type RouteExportKind = "page" | "handler" | "socket" | "loader" | "config";

export interface RouteExportInfo {
  readonly name: string;
  readonly kind: RouteExportKind;
  /** The value's type as the docs table shows it. */
  readonly type: string;
  /** What Fast does when the export is absent. */
  readonly defaultValue: string;
  readonly summary: string;
  readonly deprecated?: boolean;
}

function method<N extends string>(
  name: N,
  defaultValue = "none, 405 with an Allow header",
): RouteExportInfo & { readonly name: N } {
  return {
    name,
    kind: "handler",
    type: "`(ctx: Ctx<P>) => unknown`",
    defaultValue,
    summary: `Answers ${name} requests to the URL. Return a Response, or data sent as JSON.`,
  };
}

export const ROUTE_EXPORTS = [
  {
    name: "default",
    kind: "page",
    type: "component",
    defaultValue: "none, no page",
    summary: "The page. A file without one serves no HTML.",
  },
  method("GET"),
  method("POST"),
  method("PUT"),
  method("PATCH"),
  method("DELETE"),
  method("HEAD", "the page, else `GET` with no body, else 405 with an Allow header"),
  method("OPTIONS"),
  {
    name: "socket",
    kind: "socket",
    type: "`defineSocket({...})`",
    defaultValue: "none, no WebSocket",
    summary: "A WebSocket at the URL, typed for `socket(path)` in the browser.",
  },
  {
    name: "loader",
    kind: "loader",
    type: "`(args: LoaderArgs<P>) => data or Response`",
    defaultValue: "none, the page gets no data",
    summary:
      "Loads the page's data on the server, for a full load and each client navigation. " +
      "Needs a default export in the same file.",
  },
  {
    name: "timeout",
    kind: "config",
    type: "number or false",
    defaultValue: "`server.timeout`",
    summary: "Overrides the request deadline in milliseconds for this route.",
  },
  {
    name: "path",
    kind: "config",
    type: 'string literal, `"/u/[id]"`',
    defaultValue: "the file path",
    summary: "Serves the file at another URL.",
  },
  {
    name: "navigation",
    kind: "config",
    type: '`"server"` string literal',
    defaultValue: "client rendering",
    summary: "`server`: a client navigation fetches a server-rendered partial instead.",
  },
  {
    name: "renderMode",
    kind: "config",
    type: '`"ssr"`, `"static"`, `"isr"` or `"ppr"`',
    defaultValue:
      'resolved: `"static"` when the page needs nothing from the request, `"ssr"` otherwise',
    summary: "How and when the page is rendered and cached. A declared mode always wins.",
  },
  {
    name: "revalidate",
    kind: "config",
    type: "number, seconds",
    defaultValue: "`60`",
    summary:
      "ISR: how long a cached page is served before it is rendered again in the background. " +
      "0 never caches.",
  },
  {
    name: "pprPatchDelay",
    kind: "config",
    type: "number, milliseconds",
    defaultValue: "`0`",
    summary: "PPR: the delay before the dynamic holes are patched in.",
  },
  {
    name: "hydrate",
    kind: "config",
    type: "boolean",
    defaultValue: "`true`, the page boots the client and hydrates",
    summary: "`false`: the page is sent with no client script, so nothing in it is interactive.",
  },
  {
    name: "params",
    kind: "config",
    type: "`() => Params[]` or a Promise of one",
    defaultValue: "none, one render of the bare path",
    summary:
      "Static and undeclared pages: the param sets `fast build` resolves and pre-renders. " +
      "Without it, an undeclared page with params is ssr.",
  },
  {
    name: "title",
    kind: "config",
    type: "string, or `(params, { data }) => string`",
    defaultValue: 'the nearest layout `title`, then the config `title`, then `"Fast App"`',
    summary:
      "The document title, in the served HTML on every load and set on every client navigation. A function gets the loader result as `data`.",
  },
  {
    name: "titleTemplate",
    kind: "config",
    type: "string with exactly one `%s`",
    defaultValue: "none, titles are not wrapped",
    summary:
      "Read from a `_layout`: wraps the title of every page beneath it, inner layouts first, then the config `titleTemplate`.",
  },
  {
    name: "description",
    kind: "config",
    type: "string, or `(params, { data }) => string`",
    defaultValue: "the nearest layout `description`, then `seo.description`",
    summary:
      "With a `seo` block: the meta and Open Graph description, in the served HTML and on client navigation. Read from a `_layout` too.",
  },
  {
    name: "image",
    kind: "config",
    type: "string, or `(params, { data }) => string`",
    defaultValue: "the nearest layout `image`, then `seo.image`",
    summary:
      "With a `seo` block: the `og:image` social preview, a path in `public/` or an http or https URL. Read from a `_layout` too.",
  },
  {
    name: "sitemap",
    kind: "config",
    type: "`false`",
    defaultValue: "listed, for a static path or each `params()` set",
    summary: "`false`: the page is left out of the generated `sitemap.xml`.",
  },
  {
    name: "csrf",
    kind: "config",
    type: "`false`",
    defaultValue: "checked, a form or untyped request needs the visitor's token",
    summary:
      "`false`: this route's handlers take unsafe requests without a CSRF token, for a webhook whose sender has none.",
  },
  {
    name: "guard",
    kind: "config",
    type: "`GuardFn`",
    defaultValue: "none",
    summary: "Deprecated: Studio shows it, but file routes never run it. Use a `_middleware.ts`.",
    deprecated: true,
  },
] as const satisfies readonly RouteExportInfo[];

export type RouteExportName = (typeof ROUTE_EXPORTS)[number]["name"];

export const ROUTE_EXPORT_NAMES: ReadonlySet<string> = new Set(
  ROUTE_EXPORTS.map((entry) => entry.name),
);
