import { toWireData } from "../../core/src/router/loader";
import type { RouteParams } from "../../core/src/router/match-path";
import type { Locals } from "../../core/src/server";

export interface LoaderCall {
  params: RouteParams;
  query: Record<string, string>;
  request: Request;
  locals: Locals;
}

export type LoaderResult =
  | { kind: "none"; data: undefined }
  | { kind: "data"; data: unknown }
  | { kind: "response"; response: Response };

/** Calls a page module's loader for this request. A returned Response answers the request instead. */
export async function runLoader(
  module: Record<string, unknown>,
  args: LoaderCall,
  routePath: string,
): Promise<LoaderResult> {
  const loader = module.loader;
  if (typeof loader !== "function") return { kind: "none", data: undefined };
  const value: unknown = await (loader as (input: LoaderCall) => unknown)(args);
  if (value instanceof Response) return { kind: "response", response: value };
  return { kind: "data", data: toWireData(value, routePath) };
}

/** The answer to a client navigation's `X-Fast-Loader` request. A redirect becomes JSON the client follows. */
export function loaderReply(result: LoaderResult): Response {
  if (result.kind !== "response") return Response.json({ data: result.data ?? null });
  const location = result.response.headers.get("location");
  const isRedirect = result.response.status >= 300 && result.response.status < 400;
  if (isRedirect && location !== null) return Response.json({ redirect: location });
  return result.response;
}
