// PRD-150 FR4: a flow's forms work without JavaScript.
//
// A render that called use() rewrites each form whose action is one of its run's events:
// method="post", a hidden event id (the same on a resubmit of that form, so it applies
// once), the state shown, the CSRF token and the page to come back to. The endpoint
// answers a native post with a 303 to that page, and leaves what the person must see
// (field errors, the stale-tab notice, a refusal) in a one-time HttpOnly cookie the next
// render of that flow reads and clears (11a). Server code only.

import { escapeAttr } from "../dom/escape";
import { _scopedRenderIds, type RenderIds } from "../reactivity/env";
import { type FastServerContext, serverStorage } from "../server/context";
import { _cookiesForRequest, type CookieAPI } from "../server/cookie";
import { _csrfCookieName, CSRF_COOKIE, CSRF_FIELD, csrfToken } from "../server/csrf";
import { problemIssues } from "../validation/error";
import { STALE_NOTICE } from "./handle";
import { randomBase62 } from "./ids";
import {
  FLOW_EVENT_ID_FIELD,
  FLOW_RETURN_FIELD,
  FLOW_STATE_FIELD,
  flowMessageCookieName,
  parseFlowEventPath,
} from "./payload-key";

/** How long a message waits for the render after its 303, in seconds. */
export const FLOW_MESSAGE_MAX_AGE = 60;
/** The most a message cookie's value may take, encoded: well under a browser's 4 KB. */
export const FLOW_MESSAGE_LIMIT = 2048;

const RETURN_LIMIT = 2048;
const FIELD_LIMIT = 64;
const TEXT_LIMIT = 300;
const BASE = "http://fast.invalid";
const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);

// The markup is Fast's own, whose attribute values escape only & and ", so a quoted
// value may hold a ">".
const FORM_TAG = /<form\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
// One attribute at a time, its quoted value consumed whole, so a value's text is never
// read as an attribute of its own.
const ATTRIBUTE = /\s*([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?|[\s\S]/g;

type MessageError = "unauthorized" | "refused" | "server-error";

/** What a native post leaves for the next render. Never data, input or a run id. */
export interface FlowMessage {
  /** The step the errors are for: dropped when the run has moved on since. */
  readonly state?: string;
  readonly errors?: Readonly<Record<string, string>>;
  readonly notice?: string;
  readonly error?: MessageError;
}

/** The fields a page's payload takes from a message. */
export interface FlowMessageFields {
  readonly errors?: Readonly<Record<string, string>>;
  readonly notice: string | null;
  readonly error: MessageError | null;
}

function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 32 || Object.is(code, 127) || Object.is(code, 92)) return true;
  }
  return false;
}

/** A path on this origin to answer a native post with, or "/" for anything else. */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string" || Object.is(value.length, 0) || value.length > RETURN_LIMIT) {
    return "/";
  }
  // "//host" and "/\host" are other origins to a browser; tabs and newlines it strips.
  if (!value.startsWith("/") || value.startsWith("//") || hasControl(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return "/";
  }
  if (!Object.is(url.origin, BASE)) return "/";
  // Dot segments normalise away: "/..//host" and "/%2e%2e//host" become "//host".
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\")) return "/";
  return `${url.pathname}${url.search}`;
}

/** The message cookie for `flow`: __Host- and Secure where the CSRF cookie is. */
export function flowMessageCookieFor(
  flow: string,
  request: Request,
): { readonly name: string; readonly secure: boolean } {
  const secure = Object.is(_csrfCookieName(request), CSRF_COOKIE);
  const name = flowMessageCookieName(flow);
  return { name: secure ? `__Host-${name}` : name, secure };
}

function typeEssence(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * A browser's own form submission, not the handle's fetch: a form body on a request the
 * browser made for a document. Without Sec-Fetch-Dest (an older browser), only an Accept
 * naming text/html counts, so curl or a server's fetch keeps the JSON answers.
 */
export function isNativeFormPost(request: Request): boolean {
  if (!FORM_TYPES.has(typeEssence(request))) return false;
  const destination = request.headers.get("sec-fetch-dest") ?? "";
  if (!Object.is(destination, "")) return Object.is(destination, "document");
  return (request.headers.get("accept") ?? "").toLowerCase().includes("text/html");
}

/** What a native post's answer needs from its form: where to go back to, and the state shown. */
export interface NativeFields {
  readonly returnTo: string;
  readonly shown: string | undefined;
}

/** Reads `copy`, a clone of the request taken before the endpoint read its body. */
export async function readNativeFields(copy: Request): Promise<NativeFields> {
  try {
    const fields = await copy.formData();
    const shown = fields.get(FLOW_STATE_FIELD);
    return {
      returnTo: safeReturnPath(fields.get(FLOW_RETURN_FIELD)),
      shown: typeof shown === "string" && shown.length <= FIELD_LIMIT ? shown : undefined,
    };
  } catch {
    return { returnTo: "/", shown: undefined };
  }
}

function clip(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text;
}

function encoded(message: FlowMessage): string {
  return encodeURIComponent(JSON.stringify(message));
}

/**
 * The message as a cookie value (the jar encodes it), errors cut so the encoded value
 * fits FLOW_MESSAGE_LIMIT, field by field; null when even the rest does not fit.
 */
export function encodeFlowMessage(message: FlowMessage): string | null {
  const base: FlowMessage = {
    ...(Object.is(message.state, undefined) ? {} : { state: message.state }),
    ...(Object.is(message.notice, undefined) ? {} : { notice: message.notice }),
    ...(Object.is(message.error, undefined) ? {} : { error: message.error }),
  };
  if (encoded(base).length > FLOW_MESSAGE_LIMIT) return null;
  const errors: Record<string, string> = {};
  let fitted = base;
  for (const [field, text] of Object.entries(message.errors ?? {})) {
    errors[clip(field, FIELD_LIMIT)] = clip(text, TEXT_LIMIT);
    const next = { ...base, errors: { ...errors } };
    if (encoded(next).length > FLOW_MESSAGE_LIMIT) break;
    fitted = next;
  }
  return JSON.stringify(fitted);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && !Object.is(value, null) && !Array.isArray(value);
}

/** A message cookie's value read back; null for anything not exactly what was written. */
export function parseFlowMessage(raw: string): FlowMessage | null {
  if (Object.is(raw.length, 0) || encodeURIComponent(raw).length > FLOW_MESSAGE_LIMIT) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(value)) return null;
  const { state, errors, notice, error } = value;
  if (!Object.is(state, undefined) && typeof state !== "string") return null;
  if (!Object.is(notice, undefined) && typeof notice !== "string") return null;
  if (
    !Object.is(error, undefined) &&
    !Object.is(error, "unauthorized") &&
    !Object.is(error, "refused") &&
    !Object.is(error, "server-error")
  ) {
    return null;
  }
  if (!Object.is(errors, undefined)) {
    if (!isPlainRecord(errors)) return null;
    if (Object.values(errors).some((text) => typeof text !== "string")) return null;
  }
  return value as FlowMessage;
}

function isPagePayload(body: unknown): body is { state: string; errors?: Record<string, string> } {
  return isPlainRecord(body) && typeof body.state === "string";
}

function issueErrors(body: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of problemIssues(body) ?? []) {
    const field = Object.is(issue.path.length, 0) ? "" : String(issue.path[0]);
    if (!Object.hasOwn(errors, field)) errors[field] = issue.message;
  }
  return errors;
}

/** What the person must see after `answer`, as the handle would show it; null for nothing. */
async function messageOf(answer: Response, shown: string | undefined): Promise<FlowMessage | null> {
  const status = answer.status;
  let body: unknown = null;
  try {
    body = await answer.clone().json();
  } catch {
    // No JSON: the status decides.
  }
  const state = Object.is(shown, undefined) ? {} : { state: shown };
  if (Object.is(status, 422)) return { ...state, errors: issueErrors(body) };
  if ([200, 409, 429].includes(status) && isPagePayload(body)) {
    const errors = isPlainRecord(body.errors) ? body.errors : {};
    const hasErrors = Object.keys(errors).length > 0;
    if (!Object.is(status, 409) && !hasErrors) return null;
    return {
      state: body.state,
      ...(hasErrors ? { errors } : {}),
      ...(Object.is(status, 409) ? { notice: STALE_NOTICE } : {}),
    };
  }
  if (status >= 500 && isPlainRecord(body) && Object.is(body.retry, false)) {
    return { error: "server-error" };
  }
  return { error: Object.is(status, 401) ? "unauthorized" : "refused" };
}

function writeMessage(
  jar: CookieAPI,
  cookie: { name: string; secure: boolean },
  value: string,
  maxAge: number,
): void {
  jar.set(cookie.name, value, {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

/** A 303 to `path`, a path safeReturnPath allowed. */
export function seeOther(path: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "no-store" },
  });
}

/**
 * A native post's answer: a 303 to its page, whatever `answer` was, with the message for
 * the next render in its cookie, for a flow that exists (`known`). The visitor cookie
 * `answer`'s event set stays in the jar.
 */
export async function nativeAnswer(
  answer: Response,
  request: Request,
  flow: string,
  fields: NativeFields,
  known: boolean,
): Promise<Response> {
  if (known) {
    const message = await messageOf(answer, fields.shown);
    const cookie = flowMessageCookieFor(flow, request);
    const jar = serverStorage.getStore()?.cookies ?? _cookiesForRequest(request);
    const value = Object.is(message, null) ? null : encodeFlowMessage(message as FlowMessage);
    if (!Object.is(value, null)) writeMessage(jar, cookie, value as string, FLOW_MESSAGE_MAX_AGE);
    else if (!Object.is(jar.get(cookie.name), undefined)) writeMessage(jar, cookie, "", 0);
  }
  return seeOther((await reachedRedirect(answer)) ?? fields.returnTo);
}

// A step that reached a final state with `redirect` sends the page there, as the handle does.
async function reachedRedirect(answer: Response): Promise<string | null> {
  if (!Object.is(answer.status, 200)) return null;
  let body: unknown = null;
  try {
    body = await answer.clone().json();
  } catch {
    return null;
  }
  if (!isPlainRecord(body) || !Object.is(body.applied, true)) return null;
  const target = body.redirect;
  if (typeof target !== "string") return null;
  const path = safeReturnPath(target);
  return Object.is(path, "/") && !Object.is(target, "/") ? null : path;
}

// Per render: the messages already taken (two use() calls of one flow see the same one),
// and the state each run's forms show.
const takenByRender = new WeakMap<RenderIds, Map<string, FlowMessage | null>>();
const shownByRender = new WeakMap<RenderIds, Map<string, string>>();

function readMessage(context: FastServerContext, flow: string): FlowMessage | null {
  const cookie = flowMessageCookieFor(flow, context.request);
  const raw = context.cookies.get(cookie.name);
  if (Object.is(raw, undefined) || Object.is(raw, "")) return null;
  writeMessage(context.cookies, cookie, "", 0);
  return parseFlowMessage(raw as string);
}

/**
 * The message a native post left for `flow`, taken once per request by a render: the
 * cookie is cleared as it is read. Errors for a step the run has left are dropped.
 */
export function takeFlowMessage(
  context: FastServerContext,
  flow: string,
  state: string,
): FlowMessageFields | null {
  const ids = _scopedRenderIds();
  if (Object.is(ids, undefined)) return null;
  let taken = takenByRender.get(ids as RenderIds);
  if (!taken) {
    taken = new Map();
    takenByRender.set(ids as RenderIds, taken);
  }
  if (!taken.has(flow)) taken.set(flow, readMessage(context, flow));
  const message = taken.get(flow);
  if (!message) return null;
  const current = Object.is(message.state, undefined) || Object.is(message.state, state);
  return {
    ...(current && message.errors ? { errors: Object.freeze({ ...message.errors }) } : {}),
    notice: message.notice ?? null,
    error: message.error ?? null,
  };
}

function formKey(flow: string, runId: string | null): string {
  return `${flow}\u0000${runId ?? ""}`;
}

function decodeAttr(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

interface Attribute {
  /** Lowercased; "" for text that is no attribute, kept as written. */
  readonly name: string;
  readonly value: string;
  readonly text: string;
}

function attributesOf(attrs: string): Attribute[] {
  const found: Attribute[] = [];
  for (const match of attrs.matchAll(ATTRIBUTE)) {
    const name = match[1]?.toLowerCase() ?? "";
    found.push({ name, value: match[2] ?? match[3] ?? match[4] ?? "", text: match[0] });
  }
  return found;
}

function hiddenInput(name: string, value: string): string {
  return `<input type="hidden" name="${name}" value="${escapeAttr(value)}">`;
}

function rewriteFlowForms(html: string, shown: ReadonlyMap<string, string>): string {
  let shared: { token: string; returnTo: string } | null = null;
  return html.replace(FORM_TAG, (tag: string, attrs: string) => {
    const parsed = attributesOf(attrs);
    const action = parsed.find((attribute) => Object.is(attribute.name, "action"));
    if (!action) return tag;
    let url: URL;
    try {
      url = new URL(decodeAttr(action.value), BASE);
    } catch {
      return tag;
    }
    if (!Object.is(url.origin, BASE)) return tag;
    const target = parseFlowEventPath(url.pathname);
    if (!target) return tag;
    const state = shown.get(formKey(target.flow, url.searchParams.get("run")));
    if (Object.is(state, undefined)) return tag;
    if (Object.is(shared, null)) {
      const context = serverStorage.getStore() as FastServerContext;
      const page = new URL(context.request.url);
      shared = { token: csrfToken(), returnTo: safeReturnPath(`${page.pathname}${page.search}`) };
    }
    const { token, returnTo } = shared as { token: string; returnTo: string };
    return (
      `<form${parsed
        .filter((attribute) => !Object.is(attribute.name, "method"))
        .map((attribute) => attribute.text)
        .join("")} method="post">` +
      hiddenInput(FLOW_EVENT_ID_FIELD, `ev_${randomBase62(22)}`) +
      hiddenInput(FLOW_STATE_FIELD, state as string) +
      hiddenInput(CSRF_FIELD, token) +
      hiddenInput(FLOW_RETURN_FIELD, returnTo)
    );
  });
}

/**
 * Records that this render shows `flow`'s run (`runId` for a keyed page) at `state`, so
 * its forms are rewritten once the markup is done. Outside a render it does nothing.
 */
export function noteFlowForms(flow: string, runId: string | null, state: string): void {
  const ids = _scopedRenderIds();
  if (Object.is(ids, undefined)) return;
  const render = ids as RenderIds;
  let shown = shownByRender.get(render);
  if (!shown) {
    const forms = new Map<string, string>();
    shown = forms;
    shownByRender.set(render, forms);
    render.htmlPasses ??= new Map();
    render.htmlPasses.set("flow-forms", (html) => rewriteFlowForms(html, forms));
  }
  shown.set(formKey(flow, runId), state);
}
