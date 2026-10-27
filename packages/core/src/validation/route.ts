// route({ params, query, headers, body, response }, handler): a route handler whose input
// is checked before it runs and whose return value is checked after (PRD-145). The check
// lives in the returned handler, so the server calls it like any other export: CSRF and
// middleware have already answered, and an export without route() runs exactly as
// before, at no extra cost.

import type { RouteContextBase } from "../router/route-types";
import type { RouteHandlerContext } from "../router/routes";
import { CSRF_FIELD } from "../server/csrf";
import {
  checkStandard,
  type StandardInput,
  type StandardOutput,
  type StandardSchemaV1,
} from "../socket/standard-schema";
import { checkJson, checkParsedBody, isJsonType, parseJsonBody } from "./body-guard";
import { type ValidationIssue, validationProblem } from "./error";
import { inputSchemasEnabled, responseSchemasEnabled } from "./mode";
import { checkResponse, ownResponseFailure } from "./response";

/** The schemas a route handler's input is checked against. Each part is optional. */
export interface RouteSchemas {
  readonly params?: StandardSchemaV1;
  readonly query?: StandardSchemaV1;
  readonly headers?: StandardSchemaV1;
  /**
   * A JSON body as parsed; a urlencoded or multipart form as an object (a repeated name is
   * an array, a file a `File`, the CSRF field removed); `text/plain` as a string.
   */
  readonly body?: StandardSchemaV1;
  /**
   * What the handler returns is sent as this schema's output: fields it does not
   * declare are removed. A returned `Response` is sent as it is.
   */
  readonly response?: StandardSchemaV1;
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

/** What the handler may return: the response schema's input, or any Response. */
export type RouteReturn<S extends RouteSchemas, R> = S extends {
  readonly response: infer Schema extends StandardSchemaV1;
}
  ? StandardInput<Schema> | Response
  : R;

/** What the client receives: the response schema's output, else what the handler returns. */
export type RouteResult<S extends RouteSchemas, R> = S extends {
  readonly response: infer Schema extends StandardSchemaV1;
}
  ? StandardOutput<Schema>
  : R;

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

const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);

// A file input with nothing chosen still sends a part: no filename, no bytes. It is absent,
// as an unchecked checkbox is, so `z.instanceof(File).optional()` reads it as not given.
// Bun leaves `name` undefined for `filename=""`, so both spellings count as no name.
function isEmptyFilePart(value: unknown): boolean {
  if (!(value instanceof File) || value.size !== 0) return false;
  const name = value.name as string | undefined;
  return name === undefined || name === "";
}

function typeEssence(type: string | null): string | null {
  return type === null ? null : (type.split(";")[0]?.trim().toLowerCase() ?? "");
}

function unreadable(message: string): BodyRead {
  return { ok: false, issue: { path: ["body"], message } };
}

// The guard's issue, under body.
function guarded(value: unknown): BodyRead {
  const refused = checkJson(value);
  if (refused === undefined) return { ok: true, value };
  return { ok: false, issue: { path: ["body", ...refused.path], message: refused.message } };
}

/**
 * A form as the schema sees it: no prototype, so a `__proto__` field is an own key the
 * guard then refuses; a repeated name is an array of its values, a file stays a File, and
 * an empty file part is left out. The
 * CSRF token is Fast's, checked before the handler, so no schema has to declare it.
 */
async function readForm(ctx: RouteHandlerContext): Promise<BodyRead> {
  const request = ctx.request;
  const form = Object.create(null) as Record<string, unknown>;
  if (request.bodyUsed) {
    // Another host's parser read it first: take the object it made.
    if (ctx.body === null || typeof ctx.body !== "object") return { ok: true, value: form };
    for (const [key, value] of Object.entries(ctx.body)) {
      if (!Object.is(key, CSRF_FIELD) && !isEmptyFilePart(value)) form[key] = value;
    }
    return guarded(form);
  }
  if (request.body === null) return { ok: true, value: form };
  let fields: FormData;
  try {
    fields = await request.clone().formData();
  } catch {
    return unreadable("Malformed form body");
  }
  for (const [key, value] of fields) {
    if (Object.is(key, CSRF_FIELD) || isEmptyFilePart(value)) continue;
    const seen = form[key];
    if (seen === undefined) form[key] = value;
    else if (Array.isArray(seen)) seen.push(value);
    else form[key] = [seen, value];
  }
  return guarded(form);
}

// text/plain is passed as the string it is, never parsed; an empty one is no body.
async function readText(ctx: RouteHandlerContext): Promise<BodyRead> {
  const request = ctx.request;
  if (request.bodyUsed) {
    return typeof ctx.body === "string" && ctx.body !== ""
      ? guarded(ctx.body)
      : { ok: true, value: undefined };
  }
  if (request.body === null) return { ok: true, value: undefined };
  let text: string;
  try {
    text = await request.clone().text();
  } catch {
    return unreadable("Unreadable text body");
  }
  return text === "" ? { ok: true, value: undefined } : guarded(text);
}

/**
 * The body as the schema sees it: a form or text body read from a copy of the request,
 * and JSON as the server parsed it. The server parses a JSON body before the handler;
 * undefined there means no body, or one it could not parse, and only a read of the
 * request tells the two apart.
 */
async function readBody(ctx: RouteHandlerContext): Promise<BodyRead> {
  const type = ctx.request.headers.get("content-type");
  const essence = typeEssence(type);
  if (essence !== null && FORM_TYPES.has(essence)) return readForm(ctx);
  if (Object.is(essence, "text/plain")) return readText(ctx);
  if (ctx.body !== undefined) {
    // Fast's server has guarded its own parse already; a body another host parsed from
    // JSON has not. A body another host read from a binary request is not the guard's.
    const refused = isJsonType(type) ? checkParsedBody(ctx.body) : undefined;
    if (refused === undefined) return { ok: true, value: ctx.body };
    return { ok: false, issue: { path: ["body", ...refused.path], message: refused.message } };
  }
  const request = ctx.request;
  if (request.body === null) return { ok: true, value: undefined };
  let text: string;
  try {
    text = await request.clone().text();
  } catch {
    // Already consumed by an adapter's own parser: nothing more to read.
    return { ok: true, value: undefined };
  }
  if (text === "") return { ok: true, value: undefined };
  if (!isJsonType(type)) {
    return unreadable(
      `Expected an application/json, application/x-www-form-urlencoded, multipart/form-data ` +
        `or text/plain body, got ${type ?? "none"}`,
    );
  }
  const read = parseJsonBody(text);
  if (read.ok) return read;
  return { ok: false, issue: { path: ["body", ...read.issue.path], message: read.issue.message } };
}

/**
 * A route handler whose `params`, `query`, `headers` and `body` are checked against
 * Standard Schemas (Zod 4, Valibot, ArkType) before it runs. Input that fails answers
 * 422, a body that cannot be read 400, both `application/problem+json` with `issues`.
 * With a `response` schema, the return value is sent as the schema's output; one that
 * fails throws a `ResponseValidationError`, which the server answers per environment.
 *
 * @example export const POST = route({ body: z.object({ title: z.string() }) }, ({ body }) => save(body));
 */
export function route<const S extends RouteSchemas, R>(
  schemas: S,
  handler: (ctx: RouteInput<S>) => RouteReturn<S, R> | Promise<RouteReturn<S, R>>,
): ValidatedRouteHandler<RouteResult<S, R>> {
  const responseSchema = schemas.response;
  const parts = (["params", "query", "headers", "body"] as const).filter(
    (part) => schemas[part] !== undefined,
  );

  const validated = async (
    ctx: RouteHandlerContext,
  ): Promise<Awaited<RouteResult<S, R>> | Response> => {
    // validation: false ignores the schemas: the handler gets the context as the server made it.
    const checkedParts = inputSchemasEnabled() ? parts : [];
    const inputs: Record<string, unknown> = {};
    for (const part of checkedParts) {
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
      checkedParts.map((part) =>
        checkStandard(schemas[part] as StandardSchemaV1, inputs[part], [part]),
      ),
    );
    const issues: ValidationIssue[] = [];
    const outputs: Record<string, unknown> = {};
    checks.forEach((check, index) => {
      if (check.ok) outputs[checkedParts[index] as string] = check.value;
      else issues.push(...check.issues);
    });
    if (issues.length > 0) return validationProblem(422, issues);

    const result = await handler({ ...ctx, ...outputs } as RouteInput<S>);
    if (responseSchema === undefined || result instanceof Response || !responseSchemasEnabled()) {
      return result as Awaited<RouteResult<S, R>>;
    }
    try {
      return (await checkResponse(responseSchema, result)) as Awaited<RouteResult<S, R>>;
    } catch (error) {
      throw ownResponseFailure(error, validated);
    }
  };
  return validated;
}
