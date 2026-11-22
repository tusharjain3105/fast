// PRD-150 FR3: POST /_fast/flow/<name>/<event>, the one way a page sends an event.
//
// Checks run in a fixed order, each before anything the next could reveal: CSRF (PRD-78),
// then the app's middleware, then whether the page may send the event at all
// (`from: "page"`), then `access()` for a keyed run, then the input against the event's
// schema (PRD-145). The answer is the run
// as the page should now show it, a 409 with the current state for a stale tab, or
// problem+json. A browser's own form post gets a 303 back to its page instead (forms.ts).

import { resolveModuleChain } from "../middleware/rpc-chain";
import { runChain } from "../middleware/run";
import type { MiddlewareEntry } from "../middleware/types";
import { withRequestContext } from "../rpc/context";
import { type FastServerContext, serverStorage } from "../server/context";
import { _hasValidCsrfToken, _needsCsrfCheck, CSRF_FIELD } from "../server/csrf";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { isHttpError } from "../server/http-error";
import { checkStandard } from "../socket/standard-schema";
import { checkJson, parseJsonBody } from "../validation/body-guard";
import { type ValidationIssue, validationProblem } from "../validation/error";
import { defaultFlowEngine, type FlowEngine } from "./engine";
import { failedStepOf, type FlowStepWhere, isFinalStepError, isFlowError } from "./errors";
import {
  isNativeFormPost,
  nativeAnswer,
  readNativeFields,
  safeReturnPath,
  seeOther,
} from "./forms";
import { isRunId, randomBase62 } from "./ids";
import { hashLinkCode, isLinkCode, LINK_CODE_TRIES, sameHash } from "./link";
import { flowRunMoved } from "./live-bus";
import {
  currentRun,
  eventSpec,
  flowCookieFor,
  handedOffPayload,
  isThenable,
  latestRun,
  openableById,
  pageUserKey,
  runById,
  runPayload,
  visitorRunOf,
} from "./page";
import {
  FLOW_EVENT_ID_FIELD,
  FLOW_PAGE_HEADER,
  FLOW_RETURN_FIELD,
  FLOW_STATE_FIELD,
  type FlowPage,
  parseFlowEventPath,
} from "./payload-key";
import { lookupFlow } from "./registry";
import type { RunRecord } from "./store";
import type { AnyFlow, CompiledFlow, RunRef, SendResult } from "./types";
import { currentVersion } from "./version";

// Engine rows use `$...` and `timer:...`; a page's ids are plain tokens.
// At least 22 characters: about 128 bits when random, as the handle's `ev_` ids are.
const EVENT_ID = /^[A-Za-z0-9_-]{22,64}$/;
const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);

export interface FlowEndpointOptions {
  /** Runs `fn` inside the request context a page render gets (`Fast.server`). */
  readonly withContext?: <T>(request: Request, fn: () => Promise<T>) => Promise<T>;
  /** The app's middleware: a flow's events run the chain its file sits under, as rpc() does. */
  readonly middleware?: {
    readonly entries: readonly MiddlewareEntry[];
    readonly routesDir: string;
  };
  /** `security.csrf`: false skips the token check for form bodies. Default true. */
  readonly csrf?: boolean;
  readonly hideErrors?: boolean;
  readonly onError?: (describe: string, error: unknown, requestId?: string) => void;
  readonly engine?: () => FlowEngine;
  readonly lookup?: (name: string) => AnyFlow | null;
}

interface EventBody {
  readonly eventId: string;
  /** The state the page showed when the person acted. */
  readonly state: string | undefined;
  readonly input: unknown;
  /** A native form's `_return`: the page it was sent from. */
  readonly returnTo: string | undefined;
}

export function problem(
  status: number,
  title: string,
  detail?: string,
  extra: object = {},
): Response {
  return new Response(JSON.stringify({ type: "about:blank", title, status, detail, ...extra }), {
    status,
    headers: { "Content-Type": "application/problem+json", "Cache-Control": "no-store" },
  });
}

function answer(status: number, page: FlowPage, applied: boolean, extra: object = {}): Response {
  return Response.json(
    { applied, ...page, ...extra },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

// One answer for every name or run a page may not reach, so none of them can be probed.
export function notFound(): Response {
  return problem(404, "Not Found");
}

// A visitor's run with nothing to show yet: no id, and the initial state's events.
const VISITOR = { showId: false, restartable: true } as const;

function unreadable(path: string, message: string): Response {
  return validationProblem(400, [{ path: [path], message }]);
}

function typeEssence(request: Request): string | null {
  const type = request.headers.get("content-type");
  return Object.is(type, null)
    ? null
    : ((type as string).split(";")[0]?.trim().toLowerCase() ?? "");
}

function isEmptyFile(value: unknown): boolean {
  return value instanceof File && Object.is(value.size, 0) && !value.name;
}

function newEventId(): string {
  return `ev_${randomBase62(22)}`;
}

async function readBody(request: Request): Promise<EventBody | Response> {
  const essence = typeEssence(request);
  let eventId: unknown;
  let state: unknown;
  let input: unknown;
  let returnTo: string | undefined;
  if (!Object.is(essence, null) && FORM_TYPES.has(essence as string)) {
    let fields: FormData;
    try {
      fields = await request.formData();
    } catch {
      return unreadable("body", "Malformed form body");
    }
    // No prototype, so a __proto__ field is an own key the guard then refuses.
    const form = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of fields) {
      if (Object.is(key, FLOW_RETURN_FIELD) && typeof value === "string") returnTo = value;
      if (Object.is(key, CSRF_FIELD) || Object.is(key, FLOW_RETURN_FIELD) || isEmptyFile(value)) {
        continue;
      }
      if (Object.is(key, FLOW_EVENT_ID_FIELD)) eventId = value;
      else if (Object.is(key, FLOW_STATE_FIELD)) state = value;
      else {
        const seen = form[key];
        if (Object.is(seen, undefined)) form[key] = value;
        else if (Array.isArray(seen)) seen.push(value);
        else form[key] = [seen, value];
      }
    }
    const refused = checkJson(form);
    if (refused)
      return validationProblem(400, [
        { path: ["body", ...refused.path], message: refused.message },
      ]);
    input = form;
  } else if (Object.is(essence, null) || Object.is(essence, "application/json")) {
    let text: string;
    try {
      text = await request.text();
    } catch {
      return unreadable("body", "Unreadable body");
    }
    const read = Object.is(text, "") ? { ok: true as const, value: {} } : parseJsonBody(text);
    if (!read.ok)
      return validationProblem(400, [
        { path: ["body", ...read.issue.path], message: read.issue.message },
      ]);
    const value = read.value;
    if (typeof value !== "object" || Object.is(value, null) || Array.isArray(value)) {
      return unreadable("body", "Expected an object: { eventId, state, input }");
    }
    ({ eventId, state, input } = value as { eventId?: unknown; state?: unknown; input?: unknown });
  } else {
    return unreadable("body", `Expected application/json or a form body, got ${essence}`);
  }
  if (!Object.is(eventId, undefined) && (typeof eventId !== "string" || !EVENT_ID.test(eventId))) {
    return unreadable("eventId", "An event id is 22 to 64 letters, digits, - or _");
  }
  if (!Object.is(state, undefined) && typeof state !== "string") {
    return unreadable("state", "The state shown is a state name");
  }
  return {
    eventId: (eventId as string | undefined) ?? newEventId(),
    state: state as string | undefined,
    input: input ?? undefined,
    returnTo,
  };
}

/**
 * The page the event was sent from, where a link its step makes lands: a native form's
 * `_return`, the handle's header, else a same-origin Referer. Only a path on this site.
 */
function sendingPage(request: Request, body: EventBody): string | undefined {
  const named = body.returnTo ?? request.headers.get(FLOW_PAGE_HEADER) ?? undefined;
  if (!Object.is(named, undefined)) {
    const path = safeReturnPath(named);
    return Object.is(path, "/") && !Object.is(named, "/") ? undefined : path;
  }
  const referer = request.headers.get("referer");
  if (!referer) return undefined;
  try {
    const from = new URL(referer);
    if (!Object.is(from.origin, new URL(request.url).origin)) return undefined;
    return safeReturnPath(`${from.pathname}${from.search}`);
  } catch {
    return undefined;
  }
}

/** Whether any state, or the flow itself, lets a page send `event`. */
function isPageEvent(flow: CompiledFlow, event: string): boolean {
  if (Object.is(flow.on[event]?.from, "page")) return true;
  return Object.values(flow.states).some((state) => Object.is(state.on[event]?.from, "page"));
}

/**
 * The run key of a visitor's first event: derived from its event id, so a resend whose
 * answer (and cookie) was lost finds the run that event created instead of making another.
 */
function visitorKey(flow: string, eventId: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(`${flow}\u0000${eventId}`);
  return `ev.${Buffer.from(hasher.digest()).toString("base64url").slice(0, 22)}`;
}

/**
 * A page event whose input has a 6-digit `code` while the run has a live `code` link:
 * the code that link showed applies the link's own event, in this (the starting) device's
 * context. Any other code counts against each such link; five wrong ones use it up. Null
 * lets the event go to its own handler.
 */
async function sendLinkCode(
  definition: AnyFlow,
  engine: FlowEngine,
  run: RunRecord,
  body: EventBody,
  context: FastServerContext,
  page: string | undefined,
): Promise<SendResult | null> {
  const code = (body.input as { code?: unknown } | null | undefined)?.code;
  if (typeof body.input !== "object" || !isLinkCode(code)) return null;
  const store = await engine.store();
  const now = engine.now();
  const links = store.liveCodeLinks(run.id, now);
  if (Object.is(links.length, 0)) return null;
  const typed = hashLinkCode(run.id, code);
  const match = links.find(
    (link) => !Object.is(link.codeHash, null) && sameHash(link.codeHash as string, typed),
  );
  if (!match) {
    for (const link of links) store.missLinkCode(link.hash, LINK_CODE_TRIES, now);
    return null;
  }
  if (!store.useLink(match.hash, now, "code", null)) return null;
  let result: SendResult;
  try {
    result = await engine.send(definition, { id: run.id }, match.event, undefined, {
      eventId: body.eventId,
      sender: "server",
      actor: "link",
      request: context.request,
      session: context.session,
      page,
    });
  } catch (error) {
    // Claimed but never applied: the link says it no longer works, not that it was used.
    store.setLinkResult(match.hash, { state: run.state, applied: false });
    throw error;
  }
  store.setLinkResult(match.hash, { state: result.state, applied: result.applied });
  return result;
}

/** What `POST /_fast/flow/<name>/<event>` answers. */
export async function handleFlowEvent(
  request: Request,
  options: FlowEndpointOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const target = parseFlowEventPath(url.pathname);
  if (Object.is(target, null)) return notFound();
  if (!Object.is(request.method, "POST")) {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const named = target as FlowTarget;
  // A browser's own form post (no JavaScript) answers 303 to its page in every case (FR4);
  // the handle's fetch keeps the answers below.
  if (isNativeFormPost(request)) {
    // Nothing of a forged post is read, and it plants no cookie.
    if (!(await passesCsrf(request, options))) return seeOther("/");
    // The form's own fields are read from a copy once the endpoint has answered, so the
    // order stays CSRF, middleware, lookup, body.
    const copy = request.clone();
    const answered = await answerEvent(request, url, named, options);
    const known = !Object.is((options.lookup ?? lookupFlow)(named.flow), null);
    return nativeAnswer(answered, request, named.flow, await readNativeFields(copy), known);
  }
  return answerEvent(request, url, named, options);
}

// A form or untyped body can come from another site with the visitor's cookies.
export async function passesCsrf(request: Request, options: FlowEndpointOptions): Promise<boolean> {
  return !(
    (options.csrf ?? true) &&
    _needsCsrfCheck(request) &&
    !(await _hasValidCsrfToken(request))
  );
}

interface FlowTarget {
  readonly flow: string;
  readonly event: string;
}

async function answerEvent(
  request: Request,
  url: URL,
  target: FlowTarget,
  options: FlowEndpointOptions,
): Promise<Response> {
  if (!(await passesCsrf(request, options))) {
    return problem(
      403,
      "Forbidden",
      `This request has no valid CSRF token: send JSON, or render csrfToken() into a field named "${CSRF_FIELD}".`,
    );
  }
  const { flow: name, event } = target;
  const definition = (options.lookup ?? lookupFlow)(name);

  const hideErrors = options.hideErrors ?? hideErrorsByDefault();
  const describe = `flow ${name}.${event}`;
  const invoke = async (): Promise<Response> => {
    // After the middleware: a request it refuses learns nothing about flow or event names.
    // Unknown flow, unknown event and server-only event answer alike.
    if (Object.is(definition, null) || !isPageEvent((definition as AnyFlow)._compiled, event)) {
      return notFound();
    }
    const body = await readBody(request);
    if (body instanceof Response) return body;
    try {
      const context = serverStorage.getStore() as FastServerContext;
      return await apply(definition as AnyFlow, event, body, context, url, options);
    } catch (error) {
      if (isHttpError(error)) return problem(error.status, error.message);
      const step = failedStepOf(error);
      const where = Object.is(step, null)
        ? describe
        : `${describe} in state "${(step as FlowStepWhere).state}"`;
      // The handle resends a 500 unless it is told the resend would fail the same way.
      const final = isFinalStepError(error, !hideErrors) ? { retry: false } : {};
      if (hideErrors) {
        const requestId = newRequestId();
        options.onError?.(where, error, requestId);
        return problem(500, GENERIC_ERROR_MESSAGE, undefined, { requestId, ...final });
      }
      options.onError?.(where, error);
      return problem(
        500,
        GENERIC_ERROR_MESSAGE,
        error instanceof Error ? error.message : undefined,
        {
          ...final,
          ...(isFlowError(error) ? { code: error.code } : {}),
          flow: name,
          event,
          ...(Object.is(step, null) ? {} : { state: (step as FlowStepWhere).state }),
        },
      );
    }
  };

  return inFlowContext(request, url, definition, options, invoke);
}

/**
 * Runs `invoke` in the request context a page render gets, behind the chain of the flow's
 * file, as rpc() picks one; an unknown name gets the root chain, which is what a file in
 * flows/ runs anyway.
 */
export function inFlowContext(
  request: Request,
  url: URL,
  definition: AnyFlow | null,
  options: FlowEndpointOptions,
  invoke: () => Promise<Response>,
): Promise<Response> {
  const middleware = options.middleware;
  const chain = Object.is(middleware, undefined)
    ? []
    : resolveModuleChain(
        (middleware as NonNullable<typeof middleware>).entries,
        definition?._compiled.site ?? "",
        (middleware as NonNullable<typeof middleware>).routesDir,
      );
  const establish = options.withContext ?? withRequestContext;
  return establish(request, async () => {
    const context = serverStorage.getStore();
    if (Object.is(chain.length, 0) || Object.is(context, undefined)) return invoke();
    return runChain(chain, Object.assign(context as FastServerContext, { url }), invoke, {
      onError: options.onError,
      hideErrors: options.hideErrors,
    });
  });
}

// A run created by a page's first event: `$start` is rev 1 and that event's step rev 2.
const FIRST_EVENT_REV = 2;

async function apply(
  definition: AnyFlow,
  event: string,
  body: EventBody,
  context: FastServerContext,
  url: URL,
  options: FlowEndpointOptions,
): Promise<Response> {
  const flow = definition._compiled;
  const engine = options.engine?.() ?? defaultFlowEngine();
  const store = await engine.store();
  const now = engine.now();
  const cookie = flowCookieFor(flow.name, context.request);
  const runParam = url.searchParams.get("run");

  // `live`: the run this event acts on, or null for a new one. `showing`: what the page
  // shows, which may be a run that ended (its final state offers the start events).
  let live: RunRecord | null;
  let showing: RunRecord | null;
  let ref: RunRef;
  let showId = true;
  let restartable = true;
  // A visitor's cookie to set once the step names its run.
  let setsCookie = false;
  let handedOff: RunRecord | null = null;

  if (!Object.is(runParam, null)) {
    // A keyed run (or use({ id })): access() decides, and anything else is the same 404.
    const run =
      isRunId(runParam) && openableById(flow)
        ? runById(store, flow.name, runParam as string)
        : null;
    if (!run || !flow.access) return notFound();
    let allowed = (flow.access as (args: { data: unknown; session: unknown }) => unknown)({
      data: run.data,
      session: context.session,
    });
    if (isThenable(allowed)) allowed = await allowed;
    if (!Object.is(allowed, true)) return notFound();
    live = currentRun(store, run, now);
    showing = live;
    ref = { id: run.id };
    restartable = false;
  } else if (Object.is(flow.per, "visitor")) {
    showId = false;
    const reached = visitorRunOf(store, flow.name, context.cookies.get(cookie.name));
    // A link finished this run on another device: this device shows the first step and
    // its notice, and its next event starts a run of its own.
    handedOff = reached.handedOff ? reached.run : null;
    const found = reached.handedOff ? null : reached.run;
    showing = found ? currentRun(store, found, now) : null;
    live = showing && Object.is(showing.endedAt, null) ? showing : null;
    if (!live) {
      const created = store.findLiveRun(flow.name, visitorKey(flow.name, body.eventId));
      if (created) {
        // Only while the run is still at the step that event made does a resend
        // re-issue the cookie: once it moved, an event id seen in transit is no key to it.
        const recorded = store.getEvent(created.id, body.eventId);
        if (!recorded || !Object.is(created.rev, FIRST_EVENT_REV)) {
          return answer(409, runPayload(flow, store, null, now, VISITOR), false);
        }
        live = created;
        showing = created;
      }
      setsCookie = true;
    }
    ref = live ? { id: live.id } : { visitor: visitorKey(flow.name, body.eventId) };
  } else if (Object.is(flow.per, "user")) {
    const user = pageUserKey(context);
    if (!user) return problem(401, "Unauthorized", "Sign in to continue.");
    const found = store.findLiveRun(flow.name, user);
    const current = found ? currentRun(store, found, now) : null;
    live = current && Object.is(current.endedAt, null) ? current : null;
    showing = live ?? current ?? latestRun(store, flow.name, user);
    ref = { user };
  } else {
    // A per function's runs start on the server; a page reaches one by its id.
    return notFound();
  }
  const shape = { showId, restartable };
  const shownPage = (at: number): FlowPage =>
    handedOff && !showing
      ? handedOffPayload(flow, store, handedOff, at)
      : runPayload(flow, store, showing, at, shape);

  const replay = live ? store.getEvent(live.id, body.eventId) : null;
  if (Object.is(replay, null)) {
    const shown = showing?.state ?? flow.initial;
    if (!Object.is(body.state, undefined) && !Object.is(body.state, shown)) {
      return answer(409, shownPage(now), false);
    }
    // A run pinned to older code is checked by that code's schema, in the engine.
    const acting = live?.state ?? flow.initial;
    const spec = eventSpec(flow, acting, event);
    const latest = !live || Object.is(live.version, currentVersion(definition)) || !flow.pin;
    if (latest && spec?.input && Object.is(spec.from, "page")) {
      const checked = await checkStandard(spec.input, body.input);
      if (!checked.ok) return validationProblem(422, checked.issues);
    }
  }

  const page = sendingPage(context.request, body);
  // 16a: a code a link showed on another device, typed in this step's code field.
  const linked =
    live && Object.is(replay, null)
      ? await sendLinkCode(definition, engine, live, body, context, page)
      : null;
  const result: SendResult =
    linked ??
    (await engine.send(definition, ref, event, body.input, {
      eventId: body.eventId,
      sender: "page",
      request: context.request,
      session: context.session,
      page,
    }));
  // The engine also replays an event id from an ended run of the same key; without the
  // cookie that run was never this request's to see.
  if (setsCookie && Object.is(live, null) && result.duplicate) {
    return answer(409, runPayload(flow, store, null, now, VISITOR), false);
  }
  if (setsCookie && !Object.is(result.runId, null)) {
    // The cookie's ended run gives way to this one: its other tabs reconnect to follow it.
    if (showing && !Object.is(showing.id, result.runId)) flowRunMoved(showing);
    context.cookies.set(cookie.name, result.runId as string, {
      httpOnly: true,
      secure: cookie.secure,
      sameSite: "lax",
      path: "/",
      // As long as the run can still be shown: until retention removes it.
      maxAge: Math.floor(flow.retainMs / 1000),
    });
  }

  const after = Object.is(result.runId, null) ? showing : store.getRun(result.runId as string);
  const visible = after && Object.is(after.erasedAt, null) ? after : null;
  const shown =
    Object.is(visible, null) && handedOff
      ? shownPage(engine.now())
      : runPayload(flow, store, visible, engine.now(), shape);
  const extra = result.duplicate ? { duplicate: true } : {};
  if (result.applied) {
    return answer(200, { ...shown, errors: result.errors ?? {} }, true, extra);
  }
  switch (result.reason) {
    case "invalid": {
      const issues: ValidationIssue[] = (result.issues ?? []).map((message) => ({
        path: [],
        message,
      }));
      return validationProblem(422, issues);
    }
    case "server-only":
      return notFound();
    case "cooldown":
      return answer(429, shown, false);
    case "ignored":
      return answer(200, shown, false, extra);
    default:
      return answer(409, shown, false, extra);
  }
}
