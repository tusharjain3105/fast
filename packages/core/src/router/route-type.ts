import type { SocketDefinition, UpgradeContext } from "../socket/define";
import type { GuardFn } from "./guards";
import type { Ctx, LoaderArgs, ParamsOf, RoutePath } from "./route-types";
import type { RenderMode, RouteHandlerContext } from "./routes";

type ParamsFor<P> = P extends string ? ParamsOf<P> : Record<string, string | string[]>;

/**
 * The second argument of a `title` function: the loader result as `data`.
 *
 * @example export const title = (p: { id: string }, { data }: TitleContext<typeof loader>) => data.name;
 */
export interface TitleContext<L extends (...args: never[]) => unknown> {
  data: Awaited<ReturnType<L>>;
}

/**
 * What a `_layout.tsx` may export to shape titles. `Route<P>` lists `titleTemplate` too, as
 * the one list of exports Fast reads, but only a layout's is used. A layout's own `title` is
 * the default for pages beneath it that export none.
 *
 * @example export const titleTemplate = "%s | Riffline";
 */
export interface LayoutTitleExports {
  /**
   * Wraps the titles of the pages beneath the layout; exactly one `%s` marks where the title
   * goes. Nested layouts chain inner to outer, then the config `titleTemplate`.
   *
   * Default: none, titles are not wrapped
   */
  titleTemplate?: string;
  title?: string | ((params: Record<string, string | string[]>, context: TitleSlot) => string);
  /**
   * With a `seo` block: the description of the pages beneath the layout that set none (PRD-127).
   *
   * Default: the nearest layout `description`, then `seo.description`
   */
  description?:
    | string
    | ((params: Record<string, string | string[]>, context: TitleSlot) => string | undefined);
  /**
   * With a `seo` block: the social image of the pages beneath the layout that set none.
   *
   * Default: the nearest layout `image`, then `seo.image`
   */
  image?:
    | string
    | ((params: Record<string, string | string[]>, context: TitleSlot) => string | undefined);
}

// `never` so a title function that types `data` as its loader's result is assignable.
type TitleSlot = { data: never };

type StaticParams<P> = { [K in keyof ParamsFor<P>]: string };

/**
 * Every export Fast reads from a route file, one optional member each. A file's exports
 * decide what it is, so annotate any of them to get autocomplete and a type check:
 *
 * ```ts
 * export const renderMode: Route["renderMode"] = "isr";
 * export const GET: Route<"/users/[id]">["GET"] = ({ params }) => findUser(params.id);
 * ```
 *
 * `P` is the route's key in `.fast/routes.d.ts`: its file path (`/users/[id]`) or its
 * `path` override. It types `params` for the handlers, the loader, `title` and `params`.
 * Without it, params are `Record<string, string | string[]>`.
 *
 * `.fast/routes.d.ts` checks every route module against `Route<path>`, so a wrongly typed
 * export fails `tsc` even with no annotation. The error shows in `.fast/routes.check.ts`.
 *
 * A module-level `query()` export is also read, under any name: the server awaits it before
 * rendering and hands its result to the browser for hydration. It cannot be listed here by
 * name, and the unknown-export warning never flags one.
 *
 * Exports not listed here are the file's own: helpers are fine, and an `_` prefix marks one
 * as private. A name one edit away from a listed export draws a warning in `fast dev` and
 * `fast build`.
 */
export interface Route<P extends RoutePath | undefined = undefined> {
  /**
   * The page component. A file without one serves no HTML. Type its props with
   * `PageProps<typeof loader>`.
   *
   * Default: none, no page
   *
   * @example export default function User({ data }: PageProps<typeof loader>) { ... }
   */
  default?: (props: never) => unknown;

  /**
   * Answers GET requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export async function GET({ params }: Ctx<"/users/[id]">) { return findUser(params.id); }
   */
  GET?(ctx: Ctx<P>): unknown;

  /**
   * Answers POST requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export async function POST({ body }: Ctx) { return createUser(body); }
   */
  POST?(ctx: Ctx<P>): unknown;

  /**
   * Answers PUT requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export async function PUT({ params, body }: Ctx<"/users/[id]">) { ... }
   */
  PUT?(ctx: Ctx<P>): unknown;

  /**
   * Answers PATCH requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export async function PATCH({ params, body }: Ctx<"/users/[id]">) { ... }
   */
  PATCH?(ctx: Ctx<P>): unknown;

  /**
   * Answers DELETE requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export async function DELETE({ params }: Ctx<"/users/[id]">) { return new Response(null, { status: 204 }); }
   */
  DELETE?(ctx: Ctx<P>): unknown;

  /**
   * Answers HEAD requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: the page, else `GET` with no body, else 405 with an Allow header
   *
   * @example export function HEAD() { return new Response(null, { status: 200 }); }
   */
  HEAD?(ctx: Ctx<P>): unknown;

  /**
   * Answers OPTIONS requests to the URL. Return a Response, or data sent as JSON.
   *
   * Default: none, 405 with an Allow header
   *
   * @example export function OPTIONS() { return new Response(null, { headers: { Allow: "GET" } }); }
   */
  OPTIONS?(ctx: Ctx<P>): unknown;

  /**
   * A WebSocket at the URL. Its message types reach `socket(path)` in the browser.
   *
   * Default: none, no WebSocket
   *
   * @example export const socket = defineSocket({ message(ws, text) { ws.send(text); } });
   */
  socket?: SocketShape;

  /**
   * Loads the page's data on the server, for a full load and for each client navigation.
   * Return the data, or a Response (a redirect) to answer instead. Needs a default export
   * in the same file.
   *
   * Default: none, the page gets no data
   *
   * Type the argument with `LoaderArgs<P>`, not the export with `Route<P>["loader"]`: that
   * annotation hides the return type, so `PageProps<typeof loader>` types `data` as unknown.
   *
   * @example export async function loader({ params }: LoaderArgs<"/users/[id]">) { return findUser(params.id); }
   */
  loader?(args: LoaderArgs<P>): unknown;

  /**
   * Overrides the request deadline in milliseconds for this route.
   *
   * Default: `server.timeout`
   *
   * @example export const timeout = 120_000;
   */
  timeout?: number | false;

  /**
   * Serves the file at another URL. A string literal starting with `/`, built from plain
   * segments, `[name]` params and one trailing `[...name]`, as file and folder names are.
   *
   * Default: the file path
   *
   * @example export const path = "/u/[id]";
   */
  path?: `/${string}`;

  /**
   * `"server"`: a client navigation to this page fetches a server-rendered partial instead
   * of rendering in the browser. Must be a string literal.
   *
   * Default: client rendering
   *
   * @example export const navigation = "server";
   */
  navigation?: "server";

  /**
   * How and when the page is rendered: per request (`ssr`), once per path (`static`),
   * cached and refreshed (`isr`), or a cached shell with dynamic holes (`ppr`). An
   * undeclared page is resolved by `fast build` and `fast dev`.
   *
   * Default: resolved: `"static"` when the page needs nothing from the request, `"ssr"` otherwise
   *
   * @example export const renderMode = "isr";
   */
  renderMode?: RenderMode;

  /**
   * ISR: seconds a cached page is served before it is rendered again in the background.
   * 0 never caches.
   *
   * Default: `60`
   *
   * @example export const revalidate = 300;
   */
  revalidate?: number;

  /**
   * PPR: milliseconds before the dynamic holes are patched in, to see the shell in dev.
   *
   * Default: `0`
   *
   * @example export const pprPatchDelay = 500;
   */
  pprPatchDelay?: number;

  /**
   * `false`: this route's POST, PUT, PATCH and DELETE handlers take a form, text/plain or
   * untyped request without the visitor's CSRF token. For a webhook, whose sender has no
   * token; anything a browser posts should keep the check. Must be the literal `false`.
   *
   * Default: checked, a form or untyped request needs the visitor's token
   *
   * @example export const csrf = false;
   */
  csrf?: false;

  /**
   * `false`: the page is sent with no client script, so nothing in it is interactive.
   *
   * Default: `true`, the page boots the client and hydrates
   *
   * @example export const hydrate = false;
   */
  hydrate?: boolean;

  /**
   * Static and undeclared pages: the param sets `fast build` resolves and pre-renders, one
   * page each. Without it, an undeclared page with params is ssr.
   *
   * Default: none, one render of the bare path
   *
   * @example export function params() { return [{ slug: "hello" }, { slug: "world" }]; }
   */
  params?(): ReadonlyArray<StaticParams<P>> | Promise<ReadonlyArray<StaticParams<P>>>;

  /**
   * The document title: written into the served HTML, sent with server navigation partials
   * and set on client navigation. A function gets the params and, second, the loader result
   * as `{ data }`; type it with `TitleContext<typeof loader>`. Wrapped by the layouts'
   * `titleTemplate`s and the config one.
   *
   * Default: the nearest layout `title`, then the config `title`, then `"Fast App"`
   *
   * @example export const title = "About";
   * @example export const title = (params: { id: string }, { data }: TitleContext<typeof loader>) => data.name;
   */
  title?: string | ((params: ParamsFor<P>, context: TitleSlot) => string);

  /**
   * Read from a `_layout.tsx` only: wraps the title of every page beneath it, exactly one
   * `%s` marking where the title goes. Nested layouts chain inner to outer, then the config
   * `titleTemplate`. A page's own is ignored.
   *
   * Default: none, titles are not wrapped
   *
   * @example export const titleTemplate = "%s | Riffline";
   */
  titleTemplate?: string;

  /**
   * With a `seo` block in fast.config.ts: the page's meta description and `og:description`,
   * in the served HTML, sent with server navigation partials and set on client navigation.
   * A function gets the params and the loader result as `{ data }`, as `title` does. A
   * layout's is the default for the pages beneath it.
   *
   * Default: the nearest layout `description`, then `seo.description`
   *
   * @example export const description = "Everything we shipped this year.";
   * @example export const description = (_params, { data }: TitleContext<typeof loader>) => data.post.summary;
   */
  description?: string | ((params: ParamsFor<P>, context: TitleSlot) => string | undefined);

  /**
   * With a `seo` block: the page's `og:image` social preview, a path in `public/` (made
   * absolute against `server.origin`) or an http or https URL. Resolved like `description`.
   *
   * Default: the nearest layout `image`, then `seo.image`
   *
   * @example export const image = (_params, { data }: TitleContext<typeof loader>) => data.post.cover;
   */
  image?: string | ((params: ParamsFor<P>, context: TitleSlot) => string | undefined);

  /**
   * `false` leaves the page out of the generated `sitemap.xml`. A static path is listed, and
   * a dynamic page once per `params()` set; a dynamic page with no `params()` is never listed.
   *
   * Default: listed, for a static path or each `params()` set
   *
   * @example export const sitemap = false;
   */
  sitemap?: false;

  /**
   * @deprecated Studio shows it, but file routes never run it. Use a `_middleware.ts`,
   * which runs on the server for pages, route handlers and `rpc()` calls.
   *
   * Default: none
   */
  guard?: GuardFn<ParamsFor<P>>;
}

// A socket's message and data types vary per file, so only its shape is checked here.
type SocketShape = { [K in keyof SocketDefinition]?: unknown } & {
  upgrade?: (ctx: UpgradeContext) => unknown;
};

type HandlerName = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

/**
 * What `.fast/routes.check.ts` holds each route module to: `Route<P>`, except that a handler
 * may also take the looser `RouteHandlerContext` the docs and older code use. Function
 * members are properties here, so their parameters are checked strictly, not bivariantly.
 */
export type _RouteModule<P extends RoutePath | undefined> = Omit<
  Route<P>,
  HandlerName | "loader" | "params"
> & {
  [M in HandlerName]?: (ctx: Ctx<P> & RouteHandlerContext) => unknown;
} & {
  loader?: (args: LoaderArgs<P>) => unknown;
  params?: () => ReadonlyArray<StaticParams<P>> | Promise<ReadonlyArray<StaticParams<P>>>;
};
