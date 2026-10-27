// PRD-150 FR3: POST /_fast/flow/<name>/<event>, the one way a page sends an event.
//
// Checks run in a fixed order, each before anything the next could reveal: CSRF (PRD-78),
// then whether the page may send the event at all (`from: "page"`), then `access()` for a
// keyed run, then the input against the event's schema (PRD-145). The answer is the run
// as the page should now show it, a 409 with the current state for a stale tab, or
// problem+json.

import { resolveModuleChain } from "../middleware/rpc-chain";
import { runChain } from "../middleware/run";
import type { MiddlewareEntry } from "../middleware/types";
import { withRequestContext } from "../rpc/context";
import { serverStorage, type FastServerContext } from "../server/context";
import { CSRF_FIELD, _hasValidCsrfToken, _needsCsrfCheck } from "../server/csrf";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { isHttpError } from "../server/http-error";
import { checkStandard } from "../socket/standard-schema";
import { checkJson, parseJsonBody } from "../validation/body-guard";
import { type ValidationIssue, validationProblem } from "../validation/error";
import { defaultFlowEngine, type FlowEngine } from "./engine";
import { randomBase62, isRunId } from "./ids";
import { currentRun, eventSpec, isThenable, pageUserKey, runById, runPayload } from "./page";
import {
  FLOW_EVENT_ID_FIELD,
  FLOW_STATE_FIELD,
  flowCookieName,
  type FlowPage,
  parseFlowEventPath,
} from "./payload-key";
import { lookupFlow } from "./registry";
import type { RunRecord } from "./store";
import type { AnyFlow, CompiledFlow, RunRef, SendResult } from "./types";
import { currentVersion } from "./version";

// Engine rows use `$...` and `timer:...`; a page's ids are plain tokens.
const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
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
}

function problem(status: number, title: string, detail?: string, extra: object = {}): Response {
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
      if (Object.is(key, CSRF_FIELD) || isEmptyFile(value)) continue;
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
    return unreadable("eventId", "An event id is 8 to 64 letters, digits, - or _");
  }
  if (!Object.is(state, undefined) && typeof state !== "string") {
    return unreadable("state", "The state shown is a state name");
  }
  return {
    eventId: (eventId as string | undefined) ?? newEventId(),
    state: state as string | undefined,
    input: input ?? undefined,
  };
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

function liveOrNull(
  store: ReturnType<FlowEngine["openedStore"]>,
  run: RunRecord | null,
  now: number,
): RunRecord | null {
  if (!run || Object.is(store, null)) return null;
  const current = currentRun(store as NonNullable<typeof store>, run, now);
  return Object.is(current.endedAt, null) ? current : null;
}

/** What `POST /_fast/flow/<name>/<event>` answers. */
export async function handleFlowEvent(
  request: Request,
  options: FlowEndpointOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const target = parseFlowEventPath(url.pathname);
  if (Object.is(target, null)) return problem(404, "Not Found");
  if (!Object.is(request.method, "POST")) {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  // A form or untyped body can come from another site with the visitor's cookies.
  if ((options.csrf ?? true) && _needsCsrfCheck(request) && !(await _hasValidCsrfToken(request))) {
    return problem(
      403,
      "Forbidden",
      `This request has no valid CSRF token: send JSON, or render csrfToken() into a field named "${CSRF_FIELD}".`,
    );
  }
  const { flow: name, event } = target as { flow: string; event: string };
  const definition = (options.lookup ?? lookupFlow)(name);
  if (Object.is(definition, null)) return problem(404, "Not Found");
  const flow = (definition as AnyFlow)._compiled;
  // Unknown and server-only answer alike: a page learns nothing about server events.
  if (!isPageEvent(flow, event)) {
    return problem(403, "Forbidden", "This event is not sent from a page.");
  }
  const body = await readBody(request);
  if (body instanceof Response) return body;

  const hideErrors = options.hideErrors ?? hideErrorsByDefault();
  const describe = `flow ${name}.${event}`;
  const invoke = async (): Promise<Response> => {
    try {
      const context = serverStorage.getStore() as FastServerContext;
      return await apply(definition as AnyFlow, event, body, context, url, options);
    } catch (error) {
      if (isHttpError(error)) return problem(error.status, error.message);
      if (hideErrors) {
        const requestId = newRequestId();
        options.onError?.(describe, error, requestId);
        return problem(500, GENERIC_ERROR_MESSAGE, undefined, { requestId });
      }
      options.onError?.(describe, error);
      return problem(
        500,
        GENERIC_ERROR_MESSAGE,
        error instanceof Error ? error.message : undefined,
      );
    }
  };

  const establish = options.withContext ?? withRequestContext;
  const chain = Object.is(options.middleware, undefined)
    ? []
    : resolveModuleChain(
        (options.middleware as NonNullable<FlowEndpointOptions["middleware"]>).entries,
        flow.site ?? "",
        (options.middleware as NonNullable<FlowEndpointOptions["middleware"]>).routesDir,
      );
  return establish(request, async () => {
    const context = serverStorage.getStore();
    if (Object.is(chain.length, 0) || Object.is(context, undefined)) return invoke();
    return runChain(chain, Object.assign(context as FastServerContext, { url }), invoke, {
      onError: options.onError,
      hideErrors: options.hideErrors,
    });
  });
}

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
  const cookieName = flowCookieName(flow.name);
  const runParam = url.searchParams.get("run");

  let shown: RunRecord | null;
  let ref: RunRef;
  let showId = true;
  // A visitor's cookie to set once the step names its run.
  let setsCookie = false;

  if (!Object.is(runParam, null)) {
    // A keyed run (or use({ id })): access() decides, and anything else is a 404.
    const run = isRunId(runParam) ? runById(store, flow.name, runParam as string) : null;
    if (!run || !flow.access) return problem(404, "Not Found");
    let allowed = (flow.access as (args: { data: unknown; session: unknown }) => unknown)({
      data: run.data,
      session: context.session,
    });
    if (isThenable(allowed)) allowed = await allowed;
    if (!Object.is(allowed, true)) return problem(404, "Not Found");
    shown = currentRun(store, run, now);
    ref = { id: run.id };
  } else if (Object.is(flow.per, "visitor")) {
    showId = false;
    const cookie = context.cookies.get(cookieName);
    // An ended run behind the cookie: the next event starts over, with a new cookie.
    shown = liveOrNull(store, isRunId(cookie) ? runById(store, flow.name, cookie) : null, now);
    if (!shown) {
      const created = store.findLiveRun(flow.name, visitorKey(flow.name, body.eventId));
      if (created) {
        // Only the step that event made re-issues the cookie: once the run moved on, an
        // event id seen in transit is no key to it.
        const recorded = store.getEvent(created.id, body.eventId);
        if (!recorded || !Object.is(recorded.at, created.updatedAt)) {
          return answer(409, runPayload(flow, store, null, now, false), false);
        }
        shown = created;
      }
      setsCookie = true;
    }
    ref = shown ? { id: shown.id } : { visitor: visitorKey(flow.name, body.eventId) };
  } else if (Object.is(flow.per, "user")) {
    const user = pageUserKey(context);
    if (!user) return problem(401, "Unauthorized", "Sign in to continue.");
    shown = liveOrNull(store, store.findLiveRun(flow.name, user), now);
    ref = { user };
  } else {
    // A per function's runs are reached by their key's run id, checked by access().
    return problem(404, "Not Found");
  }

  const replay = shown ? store.getEvent(shown.id, body.eventId) : null;
  if (Object.is(replay, null)) {
    const state = shown?.state ?? flow.initial;
    if (!Object.is(body.state, undefined) && !Object.is(body.state, state)) {
      return answer(409, runPayload(flow, store, shown, now, showId), false);
    }
    // A run pinned to older code is checked by that code's schema, in the engine.
    const spec = eventSpec(flow, state, event);
    const latest = !shown || Object.is(shown.version, currentVersion(definition)) || !flow.pin;
    if (latest && spec?.input && Object.is(spec.from, "page")) {
      const checked = await checkStandard(spec.input, body.input);
      if (!checked.ok) return validationProblem(422, checked.issues);
    }
  }

  const result: SendResult = await engine.send(definition, ref, event, body.input, {
    eventId: body.eventId,
    sender: "page",
    request: context.request,
    session: context.session,
  });
  // The engine also replays an event id from an ended run of the same key; without the
  // cookie that run was never this request's to see.
  if (setsCookie && Object.is(shown, null) && result.duplicate) {
    return answer(409, runPayload(flow, store, null, now, false), false);
  }
  if (setsCookie && !Object.is(result.runId, null)) {
    context.cookies.set(cookieName, result.runId as string, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      // As long as the run can still be shown: until retention removes it.
      maxAge: Math.floor(flow.retainMs / 1000),
    });
  }

  const after = Object.is(result.runId, null) ? shown : store.getRun(result.runId as string);
  const visible = after && Object.is(after.erasedAt, null) ? after : null;
  const page = runPayload(flow, store, visible, engine.now(), showId);
  const extra = result.duplicate ? { duplicate: true } : {};
  if (result.applied) {
    return answer(200, { ...page, errors: result.errors ?? {} }, true, extra);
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
      return problem(403, "Forbidden", "This event is not sent from a page.");
    case "cooldown":
      return answer(429, page, false);
    case "ignored":
      return answer(200, page, false, extra);
    default:
      return answer(409, page, false, extra);
  }
}
