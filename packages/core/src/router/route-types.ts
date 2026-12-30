import type { RouteMap } from "../index";
import type { Locals } from "../server";

type SegmentParams<S extends string> = S extends `[...${infer Name}]`
  ? Record<Name, string[]>
  : S extends `[${infer Name}]`
    ? Record<Name, string>
    : S extends `:${infer Name}`
      ? Record<Name, string>
      : S extends `*${infer Name}`
        ? Record<Name extends "" ? "slug" : Name, string[]>
        : unknown;

type CollectParams<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? SegmentParams<Head> & CollectParams<Tail>
  : SegmentParams<P>;

type Flatten<T> = { [K in keyof T]: T[K] };

/** Params typed from a route id: `[id]` and `:id` are strings, `[...rest]` and `*rest` arrays. */
export type ParamsOf<P extends string> = string extends P
  ? Record<string, string | string[]>
  : unknown extends CollectParams<P>
    ? Record<string, never>
    : Flatten<CollectParams<P>>;

/**
 * Mapped route ids once `.fast/routes.d.ts` exists; any string before that. A pattern, not a URL:
 * to link to a route, build it with `routes` (docs/routing/linking-with-routes.mdx).
 */
export type RoutePath = [keyof RouteMap] extends [never] ? string : Extract<keyof RouteMap, string>;

type ParamsFor<P> = P extends string ? ParamsOf<P> : Record<string, string | string[]>;

export interface RouteContextBase {
  /** Present for live HTTP requests. Synthetic contexts can omit connection metadata. */
  readonly ip?: string;
  readonly protocol?: "http" | "https";
  request: Request;
  url: URL;
  query: Record<string, string>;
  locals: Locals;
}

/** A method handler's context. `Ctx` alone works without a path (PRD-70 principle 8). */
export type Ctx<P extends RoutePath | undefined = undefined> = RouteContextBase & {
  params: ParamsFor<P>;
  // oxlint-disable-next-line typescript/no-explicit-any -- schema-typed in PRD-70; unchanged here
  body?: any;
};

export type LoaderArgs<P extends RoutePath | undefined = undefined> = RouteContextBase & {
  params: ParamsFor<P>;
};
