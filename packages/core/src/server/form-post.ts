// PRD-49: a form() posted with JavaScript off.
//
// <Form of> posts the page with the action's id and the CSRF token; the server wrapping
// has already refused a bad token or an oversized body when this runs. Here: the id must
// name a registered server function before any app code runs, the fields are decoded by
// the type of each field's initial value, the form's own validators run, and then the
// action is called once. Invalid is a 422 re-render showing what was posted, a thrown
// Error a 400 re-render with submitError, success a 303 so a reload never posts again.
// Server code only.

import { AsyncLocalStorage } from "node:async_hooks";

import { redirectTarget } from "../reactivity/form";
import {
  _setFormServerHooks,
  FORM_ACTION_FIELD,
  type FormDefinition,
  type FormLeafDefinition,
  type PostedForm,
} from "../reactivity/form-post";
import { withRequestContext } from "../rpc/context";
import { lookupRpc } from "../rpc/registry";
import { _isPrebuild } from "../ssr/prebuild";
import { checkJson } from "../validation/body-guard";
import { isValidationError, type ValidationIssue } from "../validation/error";
import { _isIncomingRequest, serverStorage } from "./context";
import { csrfToken } from "./csrf";
import { GENERIC_ERROR_MESSAGE, newRequestId } from "./hidden-error";
import { isHttpError } from "./http-error";

const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);

interface PostedEntry {
  readonly actionId: string;
  readonly posted: PostedForm;
}

// What one page has shown for one action: the definition, the requests that rendered that
// very instance, and whether two different requests did. A form made at module level is
// the same instance on every render, and holds no request's data; a form made in a
// component is new on each render and may close over the request that made it.
interface Shown {
  readonly definition: FormDefinition;
  readonly requests: WeakSet<Request>;
  shared: boolean;
}

const shown = new Map<string, Shown>();

// The forms the discovery render for one post shows, by action id.
const discovery = new AsyncLocalStorage<Map<string, FormDefinition>>();

function shownKey(pagePattern: string, actionId: string): string {
  return `${pagePattern}#${actionId}`;
}

/** Test seam: what pages have shown. */
export function _clearFormDefinitions(): void {
  shown.clear();
}

// The post the re-render running in this scope shows. A scope rather than a map keyed by
// the Request: a middleware may hand the render a different Request object.
const postedScope = new AsyncLocalStorage<PostedEntry>();

_setFormServerHooks({
  token(): string | null {
    // A pre-built page cannot hold one visitor's token: csrfToken() refuses, and fast build
    // leaves the page to the server.
    if (_isPrebuild()) return csrfToken();
    const context = serverStorage.getStore();
    // Outside a request (a bare renderToString) there is no visitor to issue one to. A
    // cache fill's request is a copy, but its page scope is the visitor's.
    if (context === undefined) return null;
    if (!_isIncomingRequest(context.request) && context.routeUrl === undefined) return null;
    return csrfToken();
  },
  posted(actionId: string): PostedForm | undefined {
    const entry = postedScope.getStore();
    return entry !== undefined && Object.is(entry.actionId, actionId) ? entry.posted : undefined;
  },
  register(pagePattern: string, actionId: string, definition: FormDefinition): void {
    discovery.getStore()?.set(actionId, definition);
    const request = serverStorage.getStore()?.request;
    if (request === undefined) return;
    const key = shownKey(pagePattern, actionId);
    const known = shown.get(key);
    if (known !== undefined && Object.is(known.definition, definition)) {
      if (!known.requests.has(request)) known.shared = true;
      known.requests.add(request);
      return;
    }
    shown.set(key, { definition, requests: new WeakSet([request]), shared: false });
  },
  pagePattern(): string | null {
    return serverStorage.getStore()?.routeUrl?.pattern ?? null;
  },
  pageUrl(): string | null {
    const context = serverStorage.getStore();
    if (context === undefined) return null;
    if (context.routeUrl !== undefined) return context.routeUrl.href;
    const url = new URL(context.request.url);
    return url.pathname + url.search;
  },
});

/** True for a body a browser's form sends: url-encoded or multipart. */
export function isFormBody(request: Request): boolean {
  const type = request.headers.get("content-type");
  if (type === null) return false;
  return FORM_TYPES.has(type.split(";")[0]?.trim().toLowerCase() ?? "");
}

/** The post this re-render shows, for the hydration state it carries. */
export function _formPostState(): Record<string, unknown> | undefined {
  const entry = postedScope.getStore();
  if (entry === undefined) return undefined;
  const { posted } = entry;
  return {
    [`form:${entry.actionId}`]: {
      values: Object.fromEntries(posted.values),
      errors: posted.errors,
      ...(posted.submitError === null ? {} : { submitError: posted.submitError.message }),
    },
  };
}

/** True inside the re-render of a no-JS post: it is never cached. */
export function _isFormPost(): boolean {
  return postedScope.getStore() !== undefined;
}

// ---------------------------------------------------------------------------
// Decoding: by the type of each field's initial value
// ---------------------------------------------------------------------------

function isLeaf(def: unknown): def is FormLeafDefinition {
  return typeof def === "object" && def !== null && "value" in def;
}

interface ArrayDefinition {
  type: "array";
  fields: Record<string, unknown>;
}

function isArray(def: unknown): def is ArrayDefinition {
  return (
    typeof def === "object" &&
    def !== null &&
    Object.is((def as { type?: unknown }).type, "array") &&
    typeof (def as { fields?: unknown }).fields === "object"
  );
}

function strings(data: FormData, name: string): string[] {
  return data.getAll(name).filter((value): value is string => typeof value === "string");
}

// What JSON.parse would accept as a number, and nothing it would not: no Infinity, hex,
// separators or surrounding space. An exponent that overflows is refused after parsing.
const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

const NOT_A_NUMBER = "Enter a number.";

function decimal(raw: string): number | undefined {
  if (!DECIMAL.test(raw)) return undefined;
  const number = Number(raw);
  return Number.isFinite(number) ? number : undefined;
}

interface DecodedLeaf {
  /** What the action gets. */
  readonly value: unknown;
  /** What the re-render shows: as typed when it could not be decoded. */
  readonly shown: unknown;
  readonly error?: string;
}

function decodeLeaf(initial: unknown, data: FormData, name: string): DecodedLeaf {
  // A checkbox posts only when checked, so present is true and absent false.
  if (typeof initial === "boolean") return { value: data.has(name), shown: data.has(name) };
  const posted = strings(data, name);
  if (Array.isArray(initial)) {
    if (typeof initial[0] !== "number") return { value: posted, shown: posted };
    const numbers = posted.map(decimal);
    if (numbers.some((number) => number === undefined)) {
      return { value: null, shown: posted, error: NOT_A_NUMBER };
    }
    return { value: numbers, shown: numbers };
  }
  const raw = posted.at(-1);
  if (typeof initial === "number") {
    // As bind:value writes a cleared number field: null, never 0.
    if (raw === undefined || raw === "") return { value: null, shown: null };
    const number = decimal(raw);
    if (number === undefined) return { value: null, shown: raw, error: NOT_A_NUMBER };
    return { value: number, shown: number };
  }
  // Not posted (no control rendered it): the field keeps its initial value.
  const value = raw ?? initial;
  return { value, shown: value };
}

// The item indexes posted under `name`: `tags.0.label` and `tags.2.label` are items 0, 2.
function postedIndexes(data: FormData, name: string): number[] {
  const prefix = `${name}.`;
  const found = new Set<number>();
  for (const key of data.keys()) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const dot = rest.indexOf(".");
    const index = dot === -1 ? Number.NaN : Number(rest.slice(0, dot));
    if (Number.isSafeInteger(index) && index >= 0 && Object.is(String(index), rest.slice(0, dot))) {
      found.add(index);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** The form's values as its action receives them, and each field's value by its name. */
export interface DecodedForm {
  readonly values: Record<string, unknown>;
  readonly byName: Map<string, unknown>;
  /** Fields whose posted text is not of the field's type, by name. */
  readonly errors: Record<string, string>;
}

/** Decodes a post into the shape of `fields`. Only names the fields declare are read. */
export function decodeFormValues(
  fields: Readonly<Record<string, unknown>>,
  data: FormData,
): DecodedForm {
  const byName = new Map<string, unknown>();
  const errors: Record<string, string> = {};
  const walk = (
    defs: Readonly<Record<string, unknown>>,
    prefix: string,
  ): Record<string, unknown> => {
    const values: Record<string, unknown> = {};
    for (const key of Object.keys(defs)) {
      const def = defs[key];
      const name = prefix === "" ? key : `${prefix}.${key}`;
      if (isArray(def)) {
        // Renumbered from zero, as the form names its items by position.
        values[key] = postedIndexes(data, name).map((index, position) => {
          const item = walk(def.fields, `${name}.${index}`);
          if (index !== position) {
            for (const field of Object.keys(def.fields)) {
              const from = `${name}.${index}.${field}`;
              const to = `${name}.${position}.${field}`;
              byName.set(to, byName.get(from));
              byName.delete(from);
              const error = errors[from];
              delete errors[from];
              if (error !== undefined) errors[to] = error;
            }
          }
          return item;
        });
      } else if (isLeaf(def)) {
        const leaf = decodeLeaf(def.value, data, name);
        values[key] = leaf.value;
        byName.set(name, leaf.shown);
        if (leaf.error !== undefined) errors[name] = leaf.error;
      } else if (typeof def === "object" && def !== null) {
        values[key] = walk(def as Record<string, unknown>, name);
      }
    }
    return values;
  };
  return { values: walk(fields, ""), byName, errors };
}

/** Each field's error from the form's own validators, by field name. Empty when valid. */
export function validateFormValues(
  fields: Readonly<Record<string, unknown>>,
  values: Record<string, unknown>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const walk = (
    defs: Readonly<Record<string, unknown>>,
    current: Record<string, unknown>,
    prefix: string,
  ): void => {
    for (const key of Object.keys(defs)) {
      const def = defs[key];
      const name = prefix === "" ? key : `${prefix}.${key}`;
      if (isArray(def)) {
        const items = Array.isArray(current[key])
          ? (current[key] as Record<string, unknown>[])
          : [];
        items.forEach((item, index) => walk(def.fields, item, `${name}.${index}`));
      } else if (isLeaf(def)) {
        const validate = def.validate as ((value: unknown) => string | null) | undefined;
        const error = validate?.(current[key]) ?? null;
        if (error !== null) errors[name] = error;
      } else if (typeof def === "object" && def !== null) {
        walk(def as Record<string, unknown>, (current[key] ?? {}) as Record<string, unknown>, name);
      }
    }
  };
  walk(fields, values, "");
  return errors;
}

/**
 * The action's schema issues as field errors: the path under the argument index names
 * the field (`[0, "address", "city"]` is `address.city`). Issues naming no field are left
 * over, for submitError.
 */
export function issuesToFieldErrors(
  issues: readonly ValidationIssue[],
  names: ReadonlySet<string>,
): { errors: Record<string, string>; rest: ValidationIssue[] } {
  const errors: Record<string, string> = {};
  const rest: ValidationIssue[] = [];
  for (const issue of issues) {
    const name = issue.path.slice(1).join(".");
    if (names.has(name) && errors[name] === undefined) errors[name] = issue.message;
    else if (!names.has(name)) rest.push(issue);
  }
  return { errors, rest };
}

// ---------------------------------------------------------------------------
// The post
// ---------------------------------------------------------------------------

/** What the server answering a no-JS post supplies. */
export interface FormPostOptions {
  /** The posted page's route pattern, such as `/signup`. */
  page: string;
  /**
   * Renders the page for `request` (the post, its body still readable) and discards it,
   * so the forms it shows for this visitor are found.
   */
  discover(request: Request): Promise<void>;
  /** Renders the page for `request` with `status`; its forms show what was posted. */
  render(status: number, request: Request): Promise<Response>;
  /** Answer an unexpected throw with a generic message, as /__fast/rpc does. */
  hideErrors: boolean;
  /** A throw from the action, for the server log. */
  onError?(error: unknown, requestId?: string): void;
}

function badRequest(): Response {
  return new Response("Bad request", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Answers a no-JS post of a `<Form>`, or returns null when the body names no action (not
 * a form post: the caller answers as it did before PRD-49). The CSRF check and the body
 * limit run before this, in the server's wrapping.
 */
export async function answerFormPost(
  request: Request,
  options: FormPostOptions,
): Promise<Response | null> {
  if (!isFormBody(request)) return null;
  // Read once; each render gets a copy whose body its loader can still read.
  let bytes = new ArrayBuffer(0);
  let data: FormData;
  const copy = (): Request =>
    new Request(request.url, { method: request.method, headers: request.headers, body: bytes });
  try {
    bytes = await request.arrayBuffer();
    data = await copy().formData();
  } catch {
    return badRequest();
  }
  const actionId = data.get(FORM_ACTION_FIELD);
  if (actionId === null) return null;
  // Unknown and malformed answer alike, before any app code runs, as /__fast/rpc does.
  const entry = typeof actionId === "string" ? lookupRpc(actionId) : undefined;
  if (entry === undefined || typeof actionId !== "string") return badRequest();

  // The form this visitor's own render of the page shows: closures in a form made per
  // render may hold that request's data. Only a module-level form, the same instance on
  // two requests' renders, is reused without rendering.
  const known = shown.get(shownKey(options.page, actionId));
  let definition = known?.shared === true ? known.definition : undefined;
  if (definition === undefined) {
    const found = new Map<string, FormDefinition>();
    await discovery.run(found, () => options.discover(copy()));
    definition = found.get(actionId);
  }
  if (definition === undefined) return badRequest();

  const decoded = decodeFormValues(definition.fields, data);
  // The JSON body guard's limits, as a JSON call to the same function gets them.
  if (checkJson(decoded.values) !== undefined) return badRequest();

  const show = (
    errors: Record<string, string>,
    submitError: Error | null,
    status: number,
  ): Promise<Response> => {
    const posted = { values: decoded.byName, errors, submitError };
    return postedScope.run({ actionId, posted }, () => options.render(status, copy()));
  };

  // A value not of its field's type never reaches the action; its error wins over a validator's.
  const errors = { ...validateFormValues(definition.fields, decoded.values), ...decoded.errors };
  if (Object.keys(errors).length > 0) return show(errors, null, 422);

  const call = (): Promise<unknown> => entry.fn(decoded.values);
  let result: unknown;
  try {
    result = await (serverStorage.getStore() === undefined
      ? withRequestContext(request, call)
      : call());
  } catch (error: unknown) {
    if (isValidationError(error)) {
      const placed = issuesToFieldErrors(error.issues, new Set(decoded.byName.keys()));
      const rest = placed.rest.map((issue) => issue.message).join(" ");
      return show(placed.errors, rest === "" ? null : new Error(rest), 422);
    }
    let message: string;
    if (options.hideErrors && !isHttpError(error)) {
      const requestId = newRequestId();
      options.onError?.(error, requestId);
      message = GENERIC_ERROR_MESSAGE;
    } else {
      options.onError?.(error);
      message = error instanceof Error ? error.message : "Server error";
    }
    return show({}, new Error(message), 400);
  }

  const url = new URL(request.url);
  const target = redirectTarget(
    definition.redirect as string | ((result: unknown) => string) | undefined,
    result,
  );
  return new Response(null, {
    status: 303,
    headers: {
      Location: target ?? url.pathname + url.search,
      "Cache-Control": "no-store",
    },
  });
}
