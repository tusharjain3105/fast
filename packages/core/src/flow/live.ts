// PRD-150 FR5: GET /_fast/flow/<name>, the live stream of a page's run. Every change to
// the run (an event from any tab, a timer, a server-side send) pushes the run as the page
// shows it, with `rev`, to every open stream. The first message is the run now, so a
// reconnect catches up by itself.
//
// Subscribing is authorized as an event is: the visitor's cookie, the session's user, or
// `?run=` plus `access()`. Anything else is the endpoint's 404; a run id alone grants nothing.

import { AsyncResource } from "node:async_hooks";

import { type FastServerContext, serverStorage } from "../server/context";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { sse } from "../sse";
import { type FlowEndpointOptions, inFlowContext, notFound, problem } from "./endpoint";
import { defaultFlowEngine } from "./engine";
import { isRunId } from "./ids";
import { keyTopic, runTopic, watchFlowTopic } from "./live-bus";
import {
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
  FLOW_IDLE_EVENT,
  FLOW_MOVED_EVENT,
  FLOW_PUSH_EVENT,
  type FlowPush,
  parseFlowLivePath,
} from "./payload-key";
import { lookupFlow } from "./registry";
import type { FlowStore, RunRecord } from "./store";
import type { AnyFlow } from "./types";

/**
 * Under Bun's default 10 s idle timeout, so a quiet stream is not cut; a cut one would
 * reconnect and catch up anyway.
 */
const HEARTBEAT_MS = 8_000;

interface Follow {
  readonly topic: string;
  readonly showId: boolean;
  readonly restartable: boolean;
  /** The run the page shows now, read fresh for every push. */
  read(store: FlowStore): RunRecord | null;
  /** For the device that started a visitor's run: whether a link has moved it elsewhere since. */
  handedOff?(store: FlowStore): boolean;
}

async function resolveFollow(
  definition: AnyFlow,
  store: FlowStore,
  url: URL,
  context: FastServerContext,
): Promise<Follow | "idle" | null> {
  const flow = definition._compiled;
  const runParam = url.searchParams.get("run");
  if (!Object.is(runParam, null)) {
    const run =
      isRunId(runParam) && openableById(flow)
        ? runById(store, flow.name, runParam as string)
        : null;
    if (!run || !flow.access) return null;
    let allowed = (flow.access as (args: { data: unknown; session: unknown }) => unknown)({
      data: run.data,
      session: context.session,
    });
    if (isThenable(allowed)) allowed = await allowed;
    if (!Object.is(allowed, true)) return null;
    return {
      topic: runTopic(run.id),
      showId: true,
      restartable: false,
      read: (current) => runById(current, flow.name, run.id),
    };
  }
  if (Object.is(flow.per, "visitor")) {
    const value = context.cookies.get(flowCookieFor(flow.name, context.request).name);
    const run = visitorRunOf(store, flow.name, value).run;
    if (!run) return "idle";
    const starting = !(value as string).includes(".");
    return {
      topic: runTopic(run.id),
      showId: false,
      restartable: true,
      read: (current) => runById(current, flow.name, run.id),
      handedOff: starting ? (current) => current.listHandoffs(run.id).length > 0 : undefined,
    };
  }
  if (Object.is(flow.per, "user")) {
    // Signed out the page shows `initial` and its events answer 401: nothing to follow.
    const user = pageUserKey(context);
    if (!user) return "idle";
    return {
      topic: keyTopic(flow.name, user),
      showId: true,
      restartable: true,
      read: (current) => latestRun(current, flow.name, user),
    };
  }
  return null;
}

/** What `GET /_fast/flow/<name>` answers: an event stream, or the endpoint's 404. */
export async function handleFlowLive(
  request: Request,
  options: FlowEndpointOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const name = parseFlowLivePath(url.pathname);
  if (Object.is(name, null)) return notFound();
  if (!Object.is(request.method, "GET")) {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  const lookup = options.lookup ?? lookupFlow;
  const definition = lookup(name as string);
  const invoke = async (): Promise<Response> => {
    if (Object.is(definition, null)) return notFound();
    const engine = options.engine?.() ?? defaultFlowEngine();
    try {
      const store = await engine.store();
      const context = serverStorage.getStore() as FastServerContext;
      const follow = await resolveFollow(definition as AnyFlow, store, url, context);
      if (Object.is(follow, null)) return notFound();
      return stream(definition as AnyFlow, follow as Follow | "idle", store, request, url, options);
    } catch (error) {
      const describe = `flow ${name} live`;
      if (options.hideErrors ?? hideErrorsByDefault()) {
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
  return inFlowContext(request, url, definition, options, invoke);
}

// Status codes inside the re-check only: the answer never leaves the server.
const STILL_ALLOWED = 204;
/** How long the re-check before a push may take; past it, the stream closes. */
export const FLOW_LIVE_RECHECK_MS = 5_000;
let recheckMs = FLOW_LIVE_RECHECK_MS;

/** Test seam: a shorter re-check timeout; null restores the default. */
export function _setFlowLiveRecheckTimeout(ms: number | null): void {
  recheckMs = ms ?? FLOW_LIVE_RECHECK_MS;
}

/**
 * Asks again, as a new subscription would, whether this request may follow `topic`: the
 * app's middleware runs on its cookies, so a session that ended or an access() that now
 * refuses stops the stream.
 */
function stillAllowed(
  definition: AnyFlow,
  store: FlowStore,
  request: Request,
  url: URL,
  topic: string,
  options: FlowEndpointOptions,
): Promise<boolean> {
  const check = inFlowContext(request, url, definition, options, async () => {
    const context = serverStorage.getStore() as FastServerContext;
    const follow = await resolveFollow(definition, store, url, context);
    const same = typeof follow === "object" && Object.is(follow?.topic, topic);
    return new Response(null, { status: same ? STILL_ALLOWED : 404 });
  }).then(
    (response) => Object.is(response.status, STILL_ALLOWED),
    () => false,
  );
  // Hung middleware or access() closes the stream rather than holding it forever.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), recheckMs);
  });
  return Promise.race([check, expired]).finally(() => {
    if (!Object.is(timer, null)) clearTimeout(timer as unknown as ReturnType<typeof setTimeout>);
  });
}

function stream(
  definition: AnyFlow,
  follow: Follow | "idle",
  store: FlowStore,
  request: Request,
  url: URL,
  options: FlowEndpointOptions,
): Promise<Response> {
  const engine = options.engine?.() ?? defaultFlowEngine();
  const lookup = options.lookup ?? lookupFlow;
  const name = definition._compiled.name;

  // The definition is looked up again for each push: `fast dev` reloads flow files.
  function current(target: Follow): FlowPush {
    const flow = (lookup(name) ?? definition)._compiled;
    const run = target.read(store);
    const page =
      run && target.handedOff?.(store)
        ? handedOffPayload(flow, store, run, engine.now())
        : runPayload(flow, store, run, engine.now(), {
            showId: target.showId,
            restartable: target.restartable,
          });
    const { errors: _errors, ...push } = page;
    return push;
  }

  const respond = sse(
    (emit, { close }) => {
      if (Object.is(follow, "idle")) {
        emit(FLOW_IDLE_EVENT, {});
        close();
        return () => undefined;
      }
      const target = follow as Follow;
      const push = (): void => {
        try {
          emit(FLOW_PUSH_EVENT, current(target));
        } catch (error) {
          // A view() that throws skips this push; the page keeps what it shows.
          options.onError?.(`flow ${name} live`, error);
        }
      };
      let checking = false;
      let changedAgain = false;
      let stopped = false;
      // One check at a time; changes during it are one more push, of the latest run.
      async function checkedPush(): Promise<void> {
        if (checking) {
          changedAgain = true;
          return;
        }
        checking = true;
        do {
          changedAgain = false;
          if (!(await stillAllowed(definition, store, request, url, target.topic, options))) {
            // Ended with nothing sent: the browser reconnects and gets the 404.
            stop();
            close();
            return;
          }
          if (!stopped) push();
        } while (changedAgain && !stopped);
        checking = false;
      }
      push();
      // A change arrives in the context of whatever caused it (another device's request):
      // the re-check must read this stream's own cookies, so it runs in this context.
      const here = AsyncResource.bind((fn: () => void): void => fn());
      const unwatch = watchFlowTopic(target.topic, (change) => {
        if (change.moved) emit(FLOW_MOVED_EVENT, {});
        else here(() => void checkedPush());
      });
      function stop(): void {
        stopped = true;
        unwatch();
      }
      return stop;
    },
    { heartbeatMs: HEARTBEAT_MS },
  );
  return respond({ request });
}
