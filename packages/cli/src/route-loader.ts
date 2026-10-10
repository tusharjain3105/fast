import { toWireData } from "../../core/src/router/loader";
import type { RouteParams } from "../../core/src/router/match-path";
import type { Locals } from "../../core/src/server";
import { type HttpError, httpErrorJson, isHttpError } from "../../core/src/server/http-error";

export interface LoaderCall {
  url: URL;
  params: RouteParams;
  query: Record<string, string>;
  request: Request;
  locals: Locals;
}

export type LoaderResult =
  | { kind: "none"; data: undefined }
  | { kind: "data"; data: unknown }
  | { kind: "response"; response: Response }
  | { kind: "error"; error: HttpError };

/**
 * Calls a page module's loader for this request. A returned Response answers the
 * request instead; a thrown `error(status)` is reported for the caller to answer
 * in the shape the request asked for. Any other throw propagates.
 */
export async function runLoader(
  module: Record<string, unknown>,
  args: LoaderCall,
  routePath: string,
): Promise<LoaderResult> {
  const loader = module.loader;
  if (typeof loader !== "function") return { kind: "none", data: undefined };
  let value: unknown;
  try {
    value = await (loader as (input: LoaderCall) => unknown)(args);
  } catch (failure) {
    if (isHttpError(failure)) return { kind: "error", error: failure };
    throw failure;
  }
  if (value instanceof Response) return { kind: "response", response: value };
  return { kind: "data", data: toWireData(value, routePath) };
}

/** The answer to a client navigation's `X-Fast-Loader` request. A redirect becomes JSON the client follows. */
export function loaderReply(result: LoaderResult): Response {
  if (result.kind === "error") return httpErrorJson(result.error);
  if (result.kind !== "response") return Response.json({ data: result.data ?? null });
  const location = result.response.headers.get("location");
  const isRedirect = result.response.status >= 300 && result.response.status < 400;
  if (isRedirect && location !== null) return Response.json({ redirect: location });
  return result.response;
}
