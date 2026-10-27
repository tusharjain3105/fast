// PRD-150 FR5: GET /_fast/flow/<name>, the live stream of a page's run. Every change to
// the run (an event from any tab, a timer, a server-side send) pushes the run as the page
// shows it, with `rev`, to every open stream. The first message is the run now, so a
// reconnect catches up by itself.
//
// Subscribing is authorized as an event is: the visitor's cookie, the session's user, or
// `?run=` plus `access()`. Anything else is the endpoint's 404; a run id alone grants nothing.

import { type FastServerContext, serverStorage } from "../server/context";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { sse } from "../sse";
import { type FlowEndpointOptions, inFlowContext, notFound, problem } from "./endpoint";
import { defaultFlowEngine } from "./engine";
import { isRunId } from "./ids";
import { keyTopic, runTopic, watchFlowTopic } from "./live-bus";
import {
  flowCookieFor,
  isThenable,
  latestRun,
  openableById,
  pageUserKey,
  runById,
  runPayload,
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
    const run = isRunId(value) ? runById(store, flow.name, value) : null;
    if (!run) return "idle";
    return {
      topic: runTopic(run.id),
      showId: false,
      restartable: true,
      read: (current) => runById(current, flow.name, run.id),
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
  return inFlowContext(request, url, definition, options, async () => {
    const context = serverStorage.getStore() as FastServerContext;
    const follow = await resolveFollow(definition, store, url, context);
    const same = typeof follow === "object" && Object.is(follow?.topic, topic);
    return new Response(null, { status: same ? STILL_ALLOWED : 404 });
  }).then(
    (response) => Object.is(response.status, STILL_ALLOWED),
    () => false,
  );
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
    const { errors: _errors, ...push } = runPayload(flow, store, target.read(store), engine.now(), {
      showId: target.showId,
      restartable: target.restartable,
    });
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
      const unwatch = watchFlowTopic(target.topic, (change) => {
        if (change.moved) emit(FLOW_MOVED_EVENT, {});
        else void checkedPush();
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
