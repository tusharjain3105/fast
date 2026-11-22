import type { FastRegister } from "../index";
import type { ParamsOf } from "./route-types";

type RouteQueryValue = string | number | boolean;

/** The optional second argument of a param route in `routes`: appended as `?query#hash`. */
export interface RouteLinkOptions {
  query?: Record<string, RouteQueryValue | RouteQueryValue[] | null | undefined>;
  hash?: string;
}

type HrefSegment<S extends string> = S extends `[${string}]` ? string : S;

/** The URLs a route pattern builds: `/blogs/[slug]` gives `/blogs/${string}`. */
export type RouteHref<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? `${HrefSegment<Head>}/${RouteHref<Tail>}`
  : HrefSegment<P>;

/** A param route in `routes`, generated into `.fast/routes.d.ts` per route pattern. */
export type _RouteFn<P extends string> = (
  params: ParamsOf<P>,
  options?: RouteLinkOptions,
) => RouteHref<P> | `${RouteHref<P>}${"?" | "#"}${string}`;

interface LooseRouteNode {
  (params?: Record<string, string | string[]>, options?: RouteLinkOptions): string;
  readonly [key: string]: LooseRoute;
}

/** Before generation any key reads as a URL string, a folder of routes and a param route at once. */
type LooseRoute = string & LooseRouteNode;

/**
 * The app's routes as values (PRD-161): `routes.about` is `"/about"`, `routes.blogs.slug({ slug })`
 * builds `/blogs/<slug>`. `fast dev`, `fast build` and `fast types` register the app's shape in
 * `.fast/routes.d.ts`; before the first of them runs, every key is typed loosely as
 * `LooseRoute`, so code compiles but nothing is checked.
 */
export type Routes = FastRegister extends { routes: infer R }
  ? R
  : { readonly [key: string]: LooseRoute };

// PRD-161 task 2 replaces this with the map Fast provides in dev, build and start.
export const routes: Routes = /* @__PURE__ */ new Proxy(
  {},
  {
    get(_target, key): undefined {
      // Symbol reads come from inspection (toStringTag, toPrimitive), not from app code.
      if (typeof key === "symbol") return undefined;
      throw new Error(
        `routes.${key}: routes map not loaded yet (PRD-161 task 2). Use the URL string for now.`,
      );
    },
  },
) as Routes;
