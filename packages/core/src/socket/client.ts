import type { RouteMap } from "../index";
import { _resolveChannelUrl } from "../reactivity/channel";
import { onScopeDispose } from "../reactivity/cleanup";
import { isSSR } from "../reactivity/env";
import { calcDelay, type ReconnectOptions } from "../reactivity/live";
import { state } from "../reactivity/state";
import type { ParamsOf } from "../router/route-types";

export type SocketStatus = "connecting" | "open" | "closed";

type SocketOf<P> = P extends keyof RouteMap
  ? RouteMap[P] extends { socket: infer S }
    ? S
    : never
  : unknown;

type Untyped = { receive: unknown; send: unknown };

type MessageTypes<S> = [S] extends [never]
  ? Untyped
  : S extends { readonly "~types"?: infer T }
    ? NonNullable<T> extends { receive: infer R; send: infer W }
      ? { receive: R; send: W }
      : Untyped
    : Untyped;

/** What the browser sends is what the server receives, and the reverse. */
type ClientSend<P> = MessageTypes<SocketOf<P>>["receive"];
type ClientReceive<P> = MessageTypes<SocketOf<P>>["send"];

/** Route ids that export a socket, once the route map exists; any string before that. */
export type SocketPath = [keyof RouteMap] extends [never]
  ? string
  : Extract<
      {
        [K in keyof RouteMap]: RouteMap[K] extends { socket: infer S }
          ? [S] extends [never]
            ? never
            : K
          : never;
      }[keyof RouteMap],
      string
    >;

export interface SocketOptions<P extends string = string> {
  params?: ParamsOf<P>;
  query?: Record<string, string>;
  reconnect?: Partial<ReconnectOptions>;
}

export interface SocketClient<Send, Receive> {
  readonly status: ReturnType<typeof state<SocketStatus>>;
  /** The most recent message, parsed from JSON. */
  readonly last: ReturnType<typeof state<Receive | undefined>>;
  send(message: Send): void;
  close(): void;
}

const DEFAULT_RECONNECT: ReconnectOptions = {
  maxAttempts: 10,
  initialDelay: 500,
  maxDelay: 30000,
  jitter: true,
};

const QUEUE_LIMIT = 100;

function paramSegment(segment: string): { name: string; rest: boolean } | null {
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return { name: segment.slice(4, -1), rest: true };
  }
  if (segment.startsWith("[") && segment.endsWith("]"))
    return { name: segment.slice(1, -1), rest: false };
  if (segment.startsWith(":")) return { name: segment.slice(1), rest: false };
  if (segment.startsWith("*")) return { name: segment.slice(1) || "slug", rest: true };
  return null;
}

/** Turns a route id (`/rooms/[id]` or `/rooms/:id`) and its params into a URL path. */
export function socketUrl(
  path: string,
  params: Record<string, string | string[]> = {},
  query: Record<string, string> = {},
): string {
  const segments = path
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const param = paramSegment(segment);
      if (param === null) return segment;
      const value = params[param.name];
      if (value === undefined) throw new Error(`socket("${path}") needs params.${param.name}.`);
      const parts = Array.isArray(value) ? value : [value];
      return param.rest
        ? parts.map(encodeURIComponent).join("/")
        : encodeURIComponent(parts.join("/"));
    });
  const search = new URLSearchParams(query).toString();
  return `/${segments.join("/")}${search === "" ? "" : `?${search}`}`;
}

export function socket<P extends SocketPath>(
  path: P,
  options: SocketOptions<P> = {},
): SocketClient<ClientSend<P>, ClientReceive<P>> {
  const reconnect: ReconnectOptions = { ...DEFAULT_RECONNECT, ...options.reconnect };
  const target = socketUrl(
    path,
    options.params as Record<string, string | string[]> | undefined,
    options.query,
  );
  const status = state<SocketStatus>("connecting");
  const last = state<ClientReceive<P> | undefined>(undefined);
  const queue: string[] = [];
  let ws: WebSocket | null = null;
  let attempt = 0;
  let closedByUser = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function retry(): void {
    if (attempt >= reconnect.maxAttempts) {
      status.value = "closed";
      return;
    }
    status.value = "connecting";
    const delay = calcDelay(attempt, reconnect);
    attempt += 1;
    timer = setTimeout(() => {
      timer = null;
      if (!closedByUser) connect();
    }, delay);
  }

  function connect(): void {
    // No socket while rendering on the server; the browser opens it after hydration.
    if (isSSR) return;
    const WS = (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket;
    const next = new WS(
      _resolveChannelUrl(target, (globalThis as { location?: Location }).location),
    );
    ws = next;
    next.onopen = () => {
      status.value = "open";
      attempt = 0;
      while (queue.length > 0 && next.readyState === 1) next.send(queue.shift() as string);
    };
    next.onmessage = (event: MessageEvent) => {
      try {
        last.value = JSON.parse(String(event.data)) as ClientReceive<P>;
      } catch {
        console.error(`[socket] ${target} sent a frame that is not JSON`);
      }
    };
    next.onclose = () => {
      if (!closedByUser) retry();
    };
  }

  connect();

  const connection: SocketClient<ClientSend<P>, ClientReceive<P>> = {
    status,
    last,
    send(message: ClientSend<P>): void {
      const frame = JSON.stringify(message);
      if (ws !== null && ws.readyState === 1) {
        ws.send(frame);
        return;
      }
      // Held until the socket opens; when full, the oldest frame is dropped.
      if (queue.length >= QUEUE_LIMIT) queue.shift();
      queue.push(frame);
    },
    close(): void {
      closedByUser = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      ws?.close();
      ws = null;
      status.value = "closed";
    },
  };
  // Made while a part of the page rendered: closes when that part goes (PRD-141).
  onScopeDispose(() => connection.close());
  return connection;
}
