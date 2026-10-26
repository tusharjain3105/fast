// route({ params, query, headers, body }, handler): a route handler whose input is
// checked before it runs (PRD-145). The check lives in the returned handler, so the
// server calls it like any other export: CSRF and middleware have already answered,
// and an export without route() runs exactly as before, at no extra cost.

import type { RouteContextBase } from "../router/route-types";
import type { RouteHandlerContext } from "../router/routes";
import {
  checkStandard,
  type StandardOutput,
  type StandardSchemaV1,
} from "../socket/standard-schema";
import { type ValidationIssue, validationProblem } from "./error";

/** The schemas a route handler's input is checked against. Each part is optional. */
export interface RouteSchemas {
  readonly params?: StandardSchemaV1;
  readonly query?: StandardSchemaV1;
  readonly headers?: StandardSchemaV1;
  readonly body?: StandardSchemaV1;
}

type Part<S, K extends keyof RouteSchemas, Otherwise> = S extends {
  readonly [P in K]: infer Schema extends StandardSchemaV1;
}
  ? StandardOutput<Schema>
  : Otherwise;

/** What a `route()` handler receives: each checked part is the schema's output. */
export type RouteInput<S extends RouteSchemas> = Omit<RouteContextBase, "query"> & {
  params: Part<S, "params", Record<string, string | string[]>>;
  query: Part<S, "query", Record<string, string>>;
  body: Part<S, "body", unknown>;
} & (S extends { readonly headers: StandardSchemaV1 }
    ? { headers: Part<S, "headers", never> }
    : unknown);

/** A route handler made by `route()`: export it as `GET`, `POST` and so on. */
export type ValidatedRouteHandler<R> = (ctx: RouteHandlerContext) => Promise<Awaited<R> | Response>;

const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json$/;

function isJsonType(type: string | null): boolean {
  const essence = type?.split(";")[0]?.trim().toLowerCase() ?? "";
  return JSON_TYPE.test(essence);
}

// Repeated keys become arrays, so ?tag=a&tag=b reaches the schema as ["a", "b"].
// No prototype, so ?__proto__=a is a key like any other and cannot swap one in.
function queryOf(url: URL): Record<string, string | string[]> {
  const query = Object.create(null) as Record<string, string | string[]>;
  for (const [key, value] of url.searchParams) {
    const seen = query[key];
    if (seen === undefined) query[key] = value;
    else if (Array.isArray(seen)) seen.push(value);
    else query[key] = [seen, value];
  }
  return query;
}

type BodyRead = { ok: true; value: unknown } | { ok: false; issue: ValidationIssue };

/**
 * The body as the schema sees it. The server parses a JSON body before the handler;
 * undefined there means no body, or one it could not parse, and only a read of the
 * request tells the two apart.
 */
async function readBody(ctx: RouteHandlerContext): Promise<BodyRead> {
  if (ctx.body !== undefined) return { ok: true, value: ctx.body };
  const request = ctx.request;
  if (request.body === null) return { ok: true, value: undefined };
  const type = request.headers.get("content-type");
  let text: string;
  try {
    text = await request.clone().text();
  } catch {
    // Already consumed by an adapter's own parser: nothing more to read.
    return { ok: true, value: undefined };
  }
  if (text === "") return { ok: true, value: undefined };
  if (!isJsonType(type)) {
    return {
      ok: false,
      issue: {
        path: ["body"],
        message: `Expected an application/json body, got ${type ?? "none"}`,
      },
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, issue: { path: ["body"], message: "Malformed JSON" } };
  }
}

/**
 * A route handler whose `params`, `query`, `headers` and `body` are checked against
 * Standard Schemas (Zod 4, Valibot, ArkType) before it runs. Input that fails answers
 * 422, a body that cannot be read 400, both `application/problem+json` with `issues`.
 *
 * @example export const POST = route({ body: z.object({ title: z.string() }) }, ({ body }) => save(body));
 */
export function route<const S extends RouteSchemas, R>(
  schemas: S,
  handler: (ctx: RouteInput<S>) => R | Promise<R>,
): ValidatedRouteHandler<R> {
  const parts = (["params", "query", "headers", "body"] as const).filter(
    (part) => schemas[part] !== undefined,
  );

  return async (ctx: RouteHandlerContext): Promise<Awaited<R> | Response> => {
    const inputs: Record<string, unknown> = {};
    for (const part of parts) {
      if (part === "body") {
        const read = await readBody(ctx);
        if (!read.ok) return validationProblem(400, [read.issue]);
        inputs.body = read.value;
      } else if (part === "query") {
        inputs.query = queryOf(ctx.url ?? new URL(ctx.request.url));
      } else if (part === "headers") {
        inputs.headers = Object.fromEntries(ctx.request.headers);
      } else {
        inputs.params = ctx.params;
      }
    }

    const checks = await Promise.all(
      parts.map((part) => checkStandard(schemas[part] as StandardSchemaV1, inputs[part], [part])),
    );
    const issues: ValidationIssue[] = [];
    const outputs: Record<string, unknown> = {};
    checks.forEach((check, index) => {
      if (check.ok) outputs[parts[index] as string] = check.value;
      else issues.push(...check.issues);
    });
    if (issues.length > 0) return validationProblem(422, issues);

    return (await handler({ ...ctx, ...outputs } as RouteInput<S>)) as Awaited<R>;
  };
}
