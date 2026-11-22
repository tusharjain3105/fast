// PRD-150 FR2: what `flow.use()` returns, on the server and in the browser. The server's
// handle renders the payload; the browser's is reactive, one signal per field, and sends
// events to the endpoint following the slow-network table in prd-149-flows/02.
//
// Client code: it imports the reactivity primitives and the payload helpers, never the
// engine or the store.

import { _setStepFocusClaim, Match, Switch } from "../dom/control-flow";
import { h } from "../dom/h";
import { _claimStepFocus, _requestStepFocus } from "../dom/step-focus";
import { batch } from "../reactivity/batch";
import { compute } from "../reactivity/compute";
import { state } from "../reactivity/state";
import { applyStepTitle } from "../router/client-title";
import { _writeShallowHref } from "../router/url";
import { problemIssues } from "../validation/error";
import { randomBase62 } from "./ids";
import {
  FLOW_EVENT_ID_FIELD,
  FLOW_IDLE_EVENT,
  FLOW_MOVED_EVENT,
  FLOW_PAGE_HEADER,
  FLOW_PUSH_EVENT,
  FLOW_RETURN_FIELD,
  FLOW_STATE_FIELD,
  flowEventUrl,
  flowLiveUrl,
  type FlowPage,
  type FlowPageTimer,
  type FlowPush,
  flowStepPath,
  parseFlowEventPath,
  stableJson,
} from "./payload-key";

/** After this long without an answer, `slow` turns true. */
export const SLOW_AFTER_MS = 8_000;
/** The waits before each automatic resend; after the last, `error` is `"offline"`. */
export const RESEND_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];
/** A request with no answer by then is abandoned and resent with the same event id. */
export const REQUEST_TIMEOUT_MS = 15_000;
/** The waits before redialling a live stream the browser gave up on, longest last. */
export const STREAM_RETRY_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
/** `notice` after a 409: the run moved on in another tab or device. */
export const STALE_NOTICE = "This step was already completed";

// A Switch moves focus to a new step's heading only on pages that use a flow (U15).
_setStepFocusClaim(_claimStepFocus);

// The CSRF token is Fast's, and the event id, state and return path are the endpoint's: not input.
const RESERVED_FIELDS: ReadonlySet<string> = new Set([
  "_csrf",
  FLOW_EVENT_ID_FIELD,
  FLOW_STATE_FIELD,
  FLOW_RETURN_FIELD,
]);

/**
 * Why the last send did not go through: the network failed past the resends
 * (`retry()` sends it again), nobody is signed in, the server refused it, or the step
 * failed in a way a resend would repeat (`server-error`: sent once, not resent).
 */
export type FlowHandleError = "offline" | "unauthorized" | "refused" | "server-error";

export interface FlowSendResult<S extends string = string> {
  /** False when nothing changed: a stale tab, a refusal, input errors or a cooldown. */
  readonly applied: boolean;
  /** The run's state after the answer. */
  readonly state: S;
  readonly errors: Readonly<Record<string, string>>;
}

// Distributes over a union input (one event name in several states), so every state's
// fields are keys, not only the ones all of them share.
type FieldsOf<I> = I extends object ? keyof I & string : never;

type ErrorKeys<E> = { [N in keyof E]: FieldsOf<E[N]> }[keyof E];

/** Field errors, keyed by the fields of the events' input schemas. */
export type FlowErrors<E> = string extends keyof E
  ? Readonly<Record<string, string | undefined>>
  : { readonly [K in ErrorKeys<E>]?: string };

/** An event's input argument: required when its schema needs one, else optional. */
export type FlowInputArgs<I> = unknown extends I
  ? [input?: unknown]
  : undefined extends I
    ? [input?: I]
    : [input: I];

/**
 * A page's handle to a run. `E` maps each event the page may send to its input.
 * Every field is reactive in the browser: a node re-renders only when what it reads changes.
 */
export interface FlowHandle<
  S extends string = string,
  V = unknown,
  E = Readonly<Record<string, unknown>>,
> {
  readonly state: S;
  /** What the flow's `view()` returns; null for a flow without one. */
  readonly view: V;
  /** Field errors from `fail()` or the input schema, for the last event sent. */
  readonly errors: FlowErrors<E>;
  readonly rev: number;
  /** The run's id; null for a visitor's run (its cookie holds it) and before the first event. */
  readonly id: string | null;
  readonly cooldowns: Readonly<Record<string, number>>;
  readonly timers: readonly FlowPageTimer[];
  /** The server's clock (epoch ms) at the last answer. */
  readonly now: number;
  /** The events the current state accepts from this page. */
  readonly events: readonly string[];
  /** The URL to post `name` to: a form's `action`. With JavaScript the handle sends it. */
  event<K extends keyof E & string>(name: K): string;
  /** Sends `name`; resolves once the server answered, after any resends. */
  send<K extends keyof E & string>(
    name: K,
    ...input: FlowInputArgs<E[K]>
  ): Promise<FlowSendResult<S>>;
  /** Whether the current state offers `name` to the page now: listed, and not cooling down. */
  can(name: keyof E & string): boolean;
  /** True from a send until its answer, queued sends included. */
  readonly pending: boolean;
  /** True while a send of `name` is on its way or queued, resends included; false once offline. */
  isPending(name: keyof E & string): boolean;
  /** True once a send has waited `SLOW_AFTER_MS` for its answer. */
  readonly slow: boolean;
  readonly error: FlowHandleError | null;
  /** Sends again what went `"offline"`, with the same event id. */
  retry(): void;
  /** A message for the person: set after a stale tab's event, cleared by the next answer. */
  readonly notice: string | null;
  /** Whole seconds until `name` may be sent again; 0 when it may. */
  cooldown(name: keyof E & string): number;
  /** Whole seconds until the current state's next timer moves the run on; null with none. */
  readonly timeLeft: number | null;
  /** The current state's `screen`, given `{ run }`; nothing for a state without one. */
  readonly Screen: () => Node;
}

/** A state's `screen`: a component given the run's handle. */
// oxlint-disable-next-line typescript/no-explicit-any -- screens type their own props
export type FlowScreen = (props: { readonly run: any }) => unknown;

interface Cell<T> {
  get(): T;
  peek(): T;
  set(next: T): void;
}

// The browser's fields are signals; the server's are the payload, which never changes.
function cell<T>(initial: T, live: boolean): Cell<T> {
  if (!live) {
    let value = initial;
    return {
      get: () => value,
      peek: () => value,
      set: (next) => {
        value = next;
      },
    };
  }
  const signal = state(initial, { readonly: false });
  return {
    get: () => signal.value,
    peek: () => signal.peek(),
    set: (next) => {
      signal.value = next;
    },
  };
}

// Payload parts are JSON, so an equal one in a new object is no change for its readers.
function setIfChanged<T>(target: Cell<T>, next: T): void {
  const current = target.peek();
  if (Object.is(current, next)) return;
  if (
    typeof next === "object" &&
    !Object.is(next, null) &&
    Object.is(stableJson(current), stableJson(next))
  ) {
    return;
  }
  target.set(next);
}

/** Runs order by when they began, then by rev: a run that replaced another is newer. */
function compareRuns(
  a: { readonly started?: number; readonly rev: number },
  b: { readonly started?: number; readonly rev: number },
): number {
  const byStart = (a.started ?? 0) - (b.started ?? 0);
  return Object.is(byStart, 0) ? a.rev - b.rev : byStart;
}

type StreamLike = Pick<EventSource, "addEventListener" | "close" | "readyState"> & {
  onerror: ((event: Event) => void) | null;
};

// EventSource.CLOSED: the browser stopped retrying (an HTTP error, or the server gone).
const STREAM_CLOSED = 2;

function secondsUntil(due: number, now: number): number {
  return due > now ? Math.ceil((due - now) / 1000) : 0;
}

function isPayload(value: unknown): value is FlowPage {
  if (typeof value !== "object" || Object.is(value, null)) return false;
  const body = value as Partial<FlowPage>;
  return (
    typeof body.state === "string" && typeof body.rev === "number" && typeof body.now === "number"
  );
}

// The first message per field, keyed by the issue's first path segment.
function errorsFromIssues(body: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of problemIssues(body) ?? []) {
    const field = Object.is(issue.path.length, 0) ? "" : String(issue.path[0]);
    if (!Object.hasOwn(errors, field)) errors[field] = issue.message;
  }
  return errors;
}

function newEventId(): string {
  return `ev_${randomBase62(22)}`;
}

interface Job {
  readonly name: string;
  readonly input: unknown;
  readonly key: string;
  readonly eventId: string;
  /** The state shown when the person acted: the server judges the event against it. */
  readonly shown: string;
  attempts: number;
  readonly promise: Promise<FlowSendResult>;
  resolve(result: FlowSendResult): void;
}

interface Controls {
  adopt(payload: FlowPage): void;
  dispose(): void;
}

const controls = new WeakMap<object, Controls>();
const byRun = new Map<string, FlowHandle>();
const cached = new Map<string, FlowHandle>();
// Every browser handle, so the test seam can dispose them all.
const everyHandle = new Set<object>();
let submitListening = false;

function runKey(flow: string, runId: string | null): string {
  return `${flow}\u0000${runId ?? ""}`;
}

function formInput(form: HTMLFormElement, submitter: Element | null): Record<string, unknown> {
  const fields = new FormData(form);
  const name = submitter?.getAttribute("name");
  if (name) fields.append(name, submitter?.getAttribute("value") ?? "");
  const input: Record<string, unknown> = {};
  for (const [key, value] of fields) {
    if (RESERVED_FIELDS.has(key) || typeof value !== "string") continue;
    const seen = input[key];
    if (Object.is(seen, undefined)) input[key] = value;
    else if (Array.isArray(seen)) seen.push(value);
    else input[key] = [seen, value];
  }
  return input;
}

// One listener for every handle: a form whose action is run.event(name) sends through
// its handle. Without JavaScript the same form posts natively.
function onSubmit(event: Event): void {
  // Another handler took this submit already.
  if (event.defaultPrevented) return;
  const form = event.target as HTMLFormElement | null;
  if (!form || !Object.is(form.tagName, "FORM")) return;
  // Files cannot travel in the JSON body: such a form posts natively.
  const multipart = Object.is(form.getAttribute("enctype")?.toLowerCase(), "multipart/form-data");
  if (multipart || form.querySelector('input[type="file"]')) return;
  const action = form.getAttribute("action");
  if (!action) return;
  const base = "http://fast.invalid";
  let url: URL;
  try {
    url = new URL(action, base);
  } catch {
    return;
  }
  if (!Object.is(url.origin, base) && !Object.is(url.origin, globalThis.location?.origin)) return;
  const target = parseFlowEventPath(url.pathname);
  if (!target) return;
  const handle = byRun.get(runKey(target.flow, url.searchParams.get("run")));
  if (!handle) return;
  event.preventDefault();
  const submitter = (event as Event & { submitter?: Element | null }).submitter ?? null;
  void handle.send(target.event, formInput(form, submitter));
}

/** Creates a run's handle. `live` is the browser's: reactive, and able to send. */
export function createFlowHandle<
  S extends string = string,
  V = unknown,
  E = Readonly<Record<string, unknown>>,
>(
  flow: string,
  initial: FlowPage,
  options: {
    readonly live: boolean;
    readonly keyed?: boolean;
    /** State name to its screen, in the flow's order. */
    readonly screens?: Readonly<Record<string, FlowScreen>>;
  },
): FlowHandle<S, V, E> {
  const live = options.live;
  const screens = options.screens ?? {};
  // `urls: true`: the page's path, under which each step has its own.
  const urlBase = initial.urlBase ?? null;
  // Only a page that passed a key or { id } names its run in the URL; access() checks it.
  // A visitor's run is found by its cookie and a user's by the session.
  const keyed = options.keyed ?? false;
  const urlRun = (): string | null => (keyed ? fields.id.peek() : null);
  const fields = {
    state: cell(initial.state, live),
    view: cell(initial.view, live),
    errors: cell(initial.errors, live),
    rev: cell(initial.rev, live),
    id: cell(initial.id, live),
    cooldowns: cell(initial.cooldowns, live),
    timers: cell(initial.timers, live),
    now: cell(initial.now, live),
    events: cell(initial.events ?? [], live),
  };
  const pending = cell(false, live);
  const slow = cell(false, live);
  // A render after a native form post carries its notice or refusal (11a).
  const error = cell<FlowHandleError | null>(initial.error ?? null, live);
  const notice = cell<string | null>(initial.notice ?? null, live);
  // Re-read on every countdown tick, so cooldown() and timeLeft readers re-run.
  const tick = cell(Date.now(), live);
  // The server's clock minus this browser's, so countdowns follow the server's due times.
  let offset = initial.now - Date.now();
  let ticking: ReturnType<typeof setInterval> | null = null;
  let slowTimer: ReturnType<typeof setTimeout> | null = null;
  let waiting: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let offline = false;
  const queue: Job[] = [];
  // When the shown run began: with rev, orders answers and pushes (compareRuns).
  let started = initial.started ?? 0;
  // isPending(name)'s signals, made on first read so only events a page asks about cost one.
  const pendingByEvent = new Map<string, Cell<boolean>>();
  let stream: StreamLike | null = null;
  // The run the open stream follows, by when it began.
  let followed: number | null = null;
  let streamFailures = 0;
  let redial: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function serverNow(): number {
    if (!live) return fields.now.get();
    tick.get();
    return Date.now() + offset;
  }

  function nextDue(): number | null {
    const now = Date.now() + offset;
    const dues = [
      ...Object.values(fields.cooldowns.peek()),
      ...fields.timers.peek().map((timer) => timer.dueAt),
    ].filter((due) => due > now);
    return Object.is(dues.length, 0) ? null : Math.min(...dues);
  }

  function scheduleTicks(): void {
    if (!live || !Object.is(ticking, null) || Object.is(nextDue(), null)) return;
    ticking = setInterval(() => {
      tick.set(Date.now());
      if (Object.is(nextDue(), null) && ticking) {
        clearInterval(ticking);
        ticking = null;
      }
    }, 1000);
  }

  // A push carries no errors: they stay with the step they were for, and go when it changes.
  function adopt(payload: FlowPage | FlowPush): void {
    offset = payload.now - Date.now();
    started = payload.started ?? 0;
    if (live && !Object.is(payload.state, fields.state.peek()) && stepChanged(payload)) return;
    const errors =
      "errors" in payload
        ? (payload.errors ?? {})
        : Object.is(payload.state, fields.state.peek())
          ? fields.errors.peek()
          : {};
    batch(() => {
      setIfChanged(fields.state, payload.state);
      setIfChanged(fields.view, payload.view);
      setIfChanged(fields.errors, errors);
      setIfChanged(fields.rev, payload.rev);
      setIfChanged(fields.id, payload.id);
      setIfChanged(fields.cooldowns, payload.cooldowns ?? {});
      setIfChanged(fields.timers, payload.timers ?? []);
      setIfChanged(fields.now, payload.now);
      setIfChanged(fields.events, payload.events ?? []);
      tick.set(Date.now());
    });
    scheduleTicks();
    followRun();
  }

  // A new step (FR7, U15): a final state's redirect leaves the page; otherwise the URL
  // follows the step, the title changes, and the new heading takes focus. True when the
  // page is leaving.
  function stepChanged(payload: FlowPage | FlowPush): boolean {
    const target = payload.redirect;
    if (typeof target === "string" && target.startsWith("/") && !target.startsWith("//")) {
      globalThis.location?.assign(target);
      return true;
    }
    const title = payload.title ?? null;
    _requestStepFocus(title);
    if (!Object.is(urlBase, null) && typeof location !== "undefined") {
      const path = flowStepPath(urlBase as string, payload.state);
      if (!Object.is(location.pathname, path)) {
        const href = new URL(`${path}${location.search}`, location.href).href;
        _writeShallowHref(href, { push: true, reload: false, throttle: 0 });
      }
    }
    if (title) applyStepTitle(title);
    return false;
  }

  function isBehind(payload: { readonly started?: number; readonly rev: number }): boolean {
    return compareRuns(payload, { started, rev: fields.rev.peek() }) < 0;
  }

  function syncPending(): void {
    for (const [name, signal] of pendingByEvent) {
      const busy = !offline && queue.some((job) => Object.is(job.name, name));
      if (!Object.is(signal.peek(), busy)) signal.set(busy);
    }
  }

  function isPending(name: string): boolean {
    let signal = pendingByEvent.get(name);
    if (!signal) {
      signal = cell(!offline && queue.some((job) => Object.is(job.name, name)), live);
      pendingByEvent.set(name, signal);
    }
    return signal.get();
  }

  // Live updates (FR5): a push applies only when it is newer than what the page shows.
  function receive(push: FlowPush): void {
    if (compareRuns(push, { started, rev: fields.rev.peek() }) <= 0) return;
    batch(() => {
      adopt(push);
      // A link finished the run on another device: this tab says so.
      if (typeof push.notice === "string") notice.set(push.notice);
    });
  }

  function closeStream(): void {
    if (!Object.is(redial, null)) clearTimeout(redial as ReturnType<typeof setTimeout>);
    redial = null;
    const current = stream;
    stream = null;
    followed = null;
    current?.close();
  }

  function openStream(): void {
    const Source = (globalThis as { EventSource?: new (url: string) => StreamLike }).EventSource;
    if (disposed || !Source) return;
    closeStream();
    const source = new Source(flowLiveUrl(flow, urlRun()));
    stream = source;
    followed = started;
    source.addEventListener(FLOW_PUSH_EVENT, (event) => {
      if (!Object.is(stream, source)) return;
      streamFailures = 0;
      let body: unknown = null;
      try {
        body = JSON.parse(String((event as MessageEvent).data));
      } catch {
        return;
      }
      if (isPayload(body)) receive(body);
    });
    source.addEventListener(FLOW_IDLE_EVENT, () => {
      if (Object.is(stream, source)) closeStream();
    });
    source.addEventListener(FLOW_MOVED_EVENT, () => {
      if (Object.is(stream, source)) openStream();
    });
    source.onerror = () => {
      // While CONNECTING the browser retries by itself, and the reconnect's first message catches up.
      if (!Object.is(stream, source) || !Object.is(source.readyState, STREAM_CLOSED)) return;
      stream = null;
      followed = null;
      source.close();
      if (streamFailures >= STREAM_RETRY_MS.length * 2) return;
      const wait = STREAM_RETRY_MS[Math.min(streamFailures, STREAM_RETRY_MS.length - 1)];
      streamFailures += 1;
      redial = setTimeout(() => {
        redial = null;
        openStream();
      }, wait);
    };
  }

  // The stream follows the run the page shows: a new run (a restart, a first event) dials again.
  function followRun(): void {
    if (!live || disposed) return;
    if (Object.is(stream, null)) {
      if (Object.is(redial, null) && fields.rev.peek() > 0) openStream();
      return;
    }
    if (!Object.is(followed, started)) openStream();
  }

  function setBusy(busy: boolean): void {
    if (Object.is(pending.peek(), busy)) return;
    pending.set(busy);
  }

  // `slow` times one request, from when it starts: a resend starts the clock again.
  function startSlowClock(): void {
    slowTimer = setTimeout(() => slow.set(true), SLOW_AFTER_MS);
  }

  function stopSlowClock(): void {
    if (!Object.is(slowTimer, null)) clearTimeout(slowTimer as ReturnType<typeof setTimeout>);
    slowTimer = null;
    slow.set(false);
  }

  function result(applied: boolean): FlowSendResult {
    return { applied, state: fields.state.peek(), errors: fields.errors.peek() };
  }

  // What the answer means for the page; null when it should be sent again.
  function settle(status: number, body: unknown): FlowSendResult {
    if (Object.is(status, 422)) {
      batch(() => {
        setIfChanged(fields.errors, errorsFromIssues(body));
        error.set(null);
        notice.set(null);
      });
      return result(false);
    }
    if ([200, 409, 429].includes(status) && isPayload(body)) {
      batch(() => {
        // A push may have shown a later step already; this answer must not undo it. An
        // answer naming no run (rev 0: the run was erased) is the page's state now.
        if (!isBehind(body) || Object.is(body.rev, 0)) adopt(body);
        error.set(null);
        notice.set(Object.is(status, 409) ? STALE_NOTICE : null);
      });
      return result(
        Object.is(status, 200) && Object.is((body as { applied?: unknown }).applied, true),
      );
    }
    error.set(Object.is(status, 401) ? "unauthorized" : "refused");
    return result(false);
  }

  // One request and its whole answer: null when it failed and should be sent again.
  async function request(job: Job, signal: AbortSignal): Promise<FlowSendResult | null> {
    let response: Response;
    try {
      response = await fetch(flowEventUrl(flow, job.name, urlRun()), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          // Where a link this event's step makes should land.
          [FLOW_PAGE_HEADER]: `${location.pathname}${location.search}`,
        },
        credentials: "same-origin",
        body: JSON.stringify({ eventId: job.eventId, state: job.shown, input: job.input ?? null }),
        signal,
      });
    } catch {
      return null;
    }
    if (response.status >= 500) return finalFailure(job, response);
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // A cut-off answer to an applied event: the resend gets the stored result.
      if (Object.is(response.status, 200)) return null;
    }
    return settle(response.status, body);
  }

  // A 5xx is resent (null) unless the endpoint marked it `retry: false`: the step would
  // fail the same way again. In dev that failure also goes to the error overlay.
  async function finalFailure(job: Job, response: Response): Promise<FlowSendResult | null> {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    if (typeof body !== "object" || Object.is(body, null)) return null;
    const problem = body as Record<string, unknown>;
    if (!Object.is(problem.retry, false)) return null;
    showInOverlay(job, problem);
    batch(() => {
      error.set("server-error");
      notice.set(null);
    });
    return result(false);
  }

  function showInOverlay(job: Job, problem: Record<string, unknown>): void {
    const show = (globalThis as { __fastShowError?: unknown }).__fastShowError;
    if (typeof show !== "function") return;
    const text = (value: unknown, fallback: string): string =>
      typeof value === "string" ? value : fallback;
    const where = [
      `flow "${flow}"`,
      `state "${text(problem.state, job.shown)}"`,
      `event "${job.name}"`,
      ...(typeof problem.code === "string" ? [`code ${problem.code}`] : []),
    ].join(", ");
    show(
      `Flow error: ${flow}.${job.name}`,
      text(problem.detail, text(problem.title, "Internal Server Error")),
      `${where}\nNot resent: the same event would fail the same way.`,
    );
  }

  // The timeout covers the answer's body too: a body that stalls is a failed attempt.
  async function deliver(job: Job): Promise<FlowSendResult | null> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const expired = new Promise<"timeout">((resolve) => {
      timeout = setTimeout(() => {
        controller.abort();
        resolve("timeout");
      }, REQUEST_TIMEOUT_MS);
    });
    startSlowClock();
    try {
      const outcome = await Promise.race([request(job, controller.signal), expired]);
      return Object.is(outcome, "timeout") ? null : (outcome as FlowSendResult | null);
    } finally {
      if (!Object.is(timeout, null))
        clearTimeout(timeout as unknown as ReturnType<typeof setTimeout>);
      stopSlowClock();
    }
  }

  function pump(): void {
    if (inFlight || !Object.is(waiting, null) || offline) return;
    const job = queue[0];
    if (!job) return;
    inFlight = true;
    void deliver(job).then((answer) => {
      inFlight = false;
      if (Object.is(answer, null)) {
        job.attempts += 1;
        if (job.attempts > RESEND_DELAYS_MS.length) {
          // Nothing is on its way now: the page shows offline, not a spinner.
          offline = true;
          batch(() => {
            error.set("offline");
            setBusy(false);
            syncPending();
          });
          return;
        }
        waiting = setTimeout(
          () => {
            waiting = null;
            pump();
          },
          RESEND_DELAYS_MS[job.attempts - 1],
        );
        return;
      }
      queue.shift();
      batch(() => {
        if (Object.is(queue.length, 0)) setBusy(false);
        syncPending();
      });
      job.resolve(answer as FlowSendResult);
      pump();
    });
  }

  function retry(): void {
    if (!offline) return;
    offline = false;
    batch(() => {
      error.set(null);
      if (queue[0]) setBusy(true);
      syncPending();
    });
    if (queue[0]) queue[0].attempts = 0;
    pump();
  }

  function send(name: string, input?: unknown): Promise<FlowSendResult> {
    if (!live) {
      return Promise.reject(
        new Error(
          `flow "${flow}": send() runs in the browser, from an event handler, not in a render`,
        ),
      );
    }
    const key = `${name}\u0000${stableJson(input ?? null)}`;
    // A double click is one action: the same event and input already on its way.
    const same = queue.find((job) => Object.is(job.key, key));
    if (same) return same.promise;
    let resolve: (value: FlowSendResult) => void = () => undefined;
    const promise = new Promise<FlowSendResult>((done) => {
      resolve = done;
    });
    queue.push({
      name,
      input,
      key,
      eventId: newEventId(),
      shown: fields.state.peek(),
      attempts: 0,
      promise,
      resolve,
    });
    // While offline the send waits for retry() with the rest of the queue.
    batch(() => {
      if (!offline) setBusy(true);
      syncPending();
    });
    pump();
    return promise;
  }

  function cooldown(name: string): number {
    const due = fields.cooldowns.get()[name];
    return Object.is(due, undefined) ? 0 : secondsUntil(due as number, serverNow());
  }

  // run.Screen: the current state's screen through a Switch, so hydration, focus and
  // announcement work as they do for a hand-written one.
  function Screen(): Node {
    const names = Object.keys(screens);
    return Switch({
      on: live ? compute(() => fields.state.get()) : fields.state.get(),
      children: names.map((name) =>
        Match({
          is: name,
          children: () => h(screens[name] as never, { run: handle }) as Node,
        }),
      ),
    } as never);
  }

  const handle = {
    Screen,
    get state() {
      return fields.state.get();
    },
    get view() {
      return fields.view.get();
    },
    get errors() {
      return fields.errors.get();
    },
    get rev() {
      return fields.rev.get();
    },
    get id() {
      return fields.id.get();
    },
    get cooldowns() {
      return fields.cooldowns.get();
    },
    get timers() {
      return fields.timers.get();
    },
    get now() {
      return fields.now.get();
    },
    get events() {
      return fields.events.get();
    },
    get pending() {
      return pending.get();
    },
    isPending,
    get slow() {
      return slow.get();
    },
    get error() {
      return error.get();
    },
    get notice() {
      return notice.get();
    },
    get timeLeft() {
      const next = fields.timers.get()[0];
      return next ? secondsUntil(next.dueAt, serverNow()) : null;
    },
    event: (name: string) => flowEventUrl(flow, name, keyed ? fields.id.get() : null),
    send,
    can: (name: string) => fields.events.get().includes(name) && Object.is(cooldown(name), 0),
    retry,
    cooldown,
  } as unknown as FlowHandle<S, V, E>;

  if (!live) return handle;

  const onOnline = (): void => retry();
  globalThis.addEventListener?.("online", onOnline);
  // urls: Back or Forward onto another step's path shows the current step and fixes the URL.
  const onPopState = (): void => {
    if (Object.is(urlBase, null) || typeof location === "undefined") return;
    const here = location.pathname.replace(/\/+$/, "") || "/";
    const parent = here.slice(0, here.lastIndexOf("/")) || "/";
    if (!Object.is(here, urlBase) && !Object.is(parent, urlBase)) return;
    const path = flowStepPath(urlBase as string, fields.state.peek());
    if (Object.is(here, path)) return;
    const href = new URL(`${path}${location.search}`, location.href).href;
    // The url store follows (so url readers see the step), and the entry is fixed now.
    _writeShallowHref(href, { push: false, reload: false, throttle: 0 });
    if (!Object.is(location.href, href)) history.replaceState(history.state, "", href);
  };
  globalThis.addEventListener?.("popstate", onPopState);
  // A tab shown again re-dials a stream that had nothing to follow or gave up.
  const onVisible = (): void => {
    if (Object.is(document.visibilityState, "hidden")) return;
    if (Object.is(stream, null) && Object.is(redial, null)) openStream();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  everyHandle.add(handle);
  byRun.set(runKey(flow, keyed ? initial.id : null), handle as FlowHandle);
  if (!submitListening && typeof document !== "undefined") {
    document.addEventListener("submit", onSubmit);
    submitListening = true;
  }
  scheduleTicks();
  openStream();
  controls.set(handle, {
    adopt(payload) {
      // A send on its way brings a fresher answer than a page's payload.
      if (queue.length > 0 || payload.now <= fields.now.peek()) return;
      batch(() => {
        adopt(payload);
        if (!Object.is(payload.notice, undefined)) notice.set(payload.notice ?? null);
        if (!Object.is(payload.error, undefined)) error.set(payload.error ?? null);
      });
    },
    dispose() {
      disposed = true;
      closeStream();
      globalThis.removeEventListener?.("online", onOnline);
      globalThis.removeEventListener?.("popstate", onPopState);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      for (const timer of [slowTimer, waiting]) {
        if (!Object.is(timer, null)) clearTimeout(timer as ReturnType<typeof setTimeout>);
      }
      if (!Object.is(ticking, null)) clearInterval(ticking as ReturnType<typeof setInterval>);
    },
  });
  return handle;
}

/**
 * The browser's handle for one use() key, made once per page lifetime so every component
 * shares one queue. A later payload for it (a client navigation's partial) is adopted
 * when it is newer than what the handle shows.
 */
export function _browserFlowHandle(
  flow: string,
  entry: string,
  payload: FlowPage,
  keyed: boolean,
  screens: Readonly<Record<string, FlowScreen>> = {},
): FlowHandle {
  const existing = cached.get(entry);
  if (existing) {
    controls.get(existing)?.adopt(payload);
    return existing;
  }
  const handle = createFlowHandle(flow, payload, { live: true, keyed, screens });
  cached.set(entry, handle);
  return handle;
}

/** Test seam: forgets every browser handle, its listeners and timers. */
export function _resetFlowHandles(): void {
  for (const handle of everyHandle) controls.get(handle)?.dispose();
  everyHandle.clear();
  cached.clear();
  byRun.clear();
  if (submitListening && typeof document !== "undefined") {
    document.removeEventListener("submit", onSubmit);
  }
  submitListening = false;
}
