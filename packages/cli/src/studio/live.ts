// PRD-85 FR2: the dev server's live hub. Each app tab's bridge connection files its page,
// actions, hot updates and errors here under a tab id; Studio reads them at
// `GET /__studio/api/live` and follows them over SSE, and sends highlight and select back
// down to the tabs. Plain JSON throughout, so a later MCP bridge reads what the UI reads.

import {
  type LiveTarget,
  type MarkKind,
  parseLiveCommand,
} from "../../../core/src/devtools/highlight";
import type {
  ActionMessage,
  ErrorMessage,
  HmrMessage,
  PageMessage,
  TabMessage,
} from "../../../core/src/devtools/live";

export interface LiveTab {
  id: string;
  connected: boolean;
  /** Epoch milliseconds of the last connect. */
  connectedAt: number;
  /** What the tab shows now: the document, or the page a client navigation went to. */
  page: PageMessage | null;
  /** The last document load's timings and mismatches, which a navigation's page lacks. */
  document: LiveDocument | null;
  actions: ActionMessage[];
  hmr: HmrMessage[];
  errors: ErrorMessage[];
}

export interface LiveDocument {
  at: number;
  path: string;
  trace: string | null;
  timings: PageMessage["timings"];
  mismatches: string[];
}

export interface LiveSnapshot {
  connected: number;
  tabs: LiveTab[];
}

export type LiveEvent =
  | { type: "connect"; tab: string }
  | { type: "disconnect"; tab: string }
  | { type: "message"; tab: string; message: TabMessage };

export interface LiveHub {
  /**
   * Registers a tab's connection; returns its id, which the tab is told in a `hello`. Past
   * CONNECTED_TABS_MAX the oldest connected tab is closed, through its `close`.
   */
  connect(requested: string | null, send: (data: string) => void, close?: () => void): string;
  /** Only when `send` is still the tab's connection: a late close never drops a reconnect. */
  disconnect(tab: string, send: (data: string) => void): void;
  /** Files one message under its tab; false when the tab or the message is not one. */
  ingest(tab: string, message: unknown): boolean;
  live(): LiveSnapshot;
  subscribe(listener: (event: LiveEvent) => void): () => void;
  /** Sends highlight or select to one tab, or every connected one: how many got it, or null. */
  command(input: unknown): number | null;
}

export const ACTIONS_PER_TAB = 200;
const HMR_PER_TAB = 50;
const ERRORS_PER_TAB = 50;
// A forgotten Playwright run or a tab-restoring browser can open many tabs; the newest are the
// ones the developer is looking at, so the oldest connection makes room.
export const CONNECTED_TABS_MAX = 16;
// Closed tabs are kept for Studio to read until this many tabs are known.
const TABS_MAX = CONNECTED_TABS_MAX * 2;
const TAB_ID = /^[A-Za-z0-9_-]{6,40}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The bridge is the developer's own page, but it is still checked: Studio renders it. */
function tabMessage(value: unknown): TabMessage | null {
  if (!isRecord(value) || !isNumber(value.at)) return null;
  switch (value.type) {
    case "page":
      return typeof value.path === "string" &&
        typeof value.navigation === "boolean" &&
        isRecord(value.timings) &&
        Array.isArray(value.mismatches)
        ? (value as unknown as PageMessage)
        : null;
    case "action":
      return isNumber(value.id) &&
        isRecord(value.event) &&
        Array.isArray(value.calls) &&
        Array.isArray(value.writes) &&
        isRecord(value.patches)
        ? (value as unknown as ActionMessage)
        : null;
    case "hmr":
      return Array.isArray(value.modules) && isNumber(value.swapped) && isNumber(value.kept)
        ? (value as unknown as HmrMessage)
        : null;
    case "error":
      return typeof value.name === "string" && isNumber(value.status)
        ? (value as unknown as ErrorMessage)
        : null;
    default:
      return null;
  }
}

function pushCapped<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

export function createLiveHub(): LiveHub {
  const tabs = new Map<string, LiveTab>();
  const sockets = new Map<string, { send: (data: string) => void; close: () => void }>();
  const listeners = new Set<(event: LiveEvent) => void>();
  let counter = 0;

  function emit(event: LiveEvent): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // A closed SSE stream must not stop the next tab's message.
      }
    }
  }

  function freshId(): string {
    let id = "";
    do {
      counter += 1;
      id = `tab-${Date.now().toString(36)}${counter.toString(36)}`;
    } while (tabs.has(id));
    return id;
  }

  function evictClosed(): void {
    if (tabs.size <= TABS_MAX) return;
    for (const [id, tab] of tabs) {
      if (tabs.size <= TABS_MAX) return;
      if (!tab.connected) tabs.delete(id);
    }
  }

  function evictConnected(): void {
    // Map order is connect order, so the first entries are the oldest connections.
    for (const [id, socket] of sockets) {
      if (sockets.size < CONNECTED_TABS_MAX) return;
      disconnect(id, socket.send);
      socket.close();
    }
  }

  function connect(
    requested: string | null,
    send: (data: string) => void,
    close: () => void = () => {},
  ): string {
    evictConnected();
    // A taken id is a duplicated browser tab, which copies sessionStorage: it gets its own.
    const usable = requested !== null && TAB_ID.test(requested) && !sockets.has(requested);
    const id = usable ? requested : freshId();
    const known = tabs.get(id);
    if (known === undefined) {
      tabs.set(id, {
        id,
        connected: true,
        connectedAt: Date.now(),
        page: null,
        document: null,
        actions: [],
        hmr: [],
        errors: [],
      });
    } else {
      known.connected = true;
      known.connectedAt = Date.now();
    }
    sockets.set(id, { send, close });
    evictClosed();
    send(JSON.stringify({ type: "hello", tab: id }));
    emit({ type: "connect", tab: id });
    return id;
  }

  function disconnect(id: string, send: (data: string) => void): void {
    // An evicted tab's socket still closes afterwards, maybe after the tab reconnected under
    // the same id: only the connection that is current may end it.
    if (!Object.is(sockets.get(id)?.send, send)) return;
    sockets.delete(id);
    const tab = tabs.get(id);
    if (tab === undefined) return;
    tab.connected = false;
    emit({ type: "disconnect", tab: id });
    evictClosed();
  }

  function ingest(id: string, value: unknown): boolean {
    const tab = tabs.get(id);
    const message = tabMessage(value);
    if (tab === undefined || message === null) return false;
    switch (message.type) {
      case "page":
        tab.page = message;
        if (!message.navigation) {
          tab.document = {
            at: message.at,
            path: message.path,
            trace: message.trace,
            timings: message.timings,
            mismatches: message.mismatches,
          };
        }
        break;
      case "action":
        pushCapped(tab.actions, message, ACTIONS_PER_TAB);
        break;
      case "hmr":
        pushCapped(tab.hmr, message, HMR_PER_TAB);
        break;
      case "error":
        pushCapped(tab.errors, message, ERRORS_PER_TAB);
        break;
    }
    emit({ type: "message", tab: id, message });
    return true;
  }

  function live(): LiveSnapshot {
    const list = [...tabs.values()].map((tab) => ({
      ...tab,
      actions: tab.actions.slice(),
      hmr: tab.hmr.slice(),
      errors: tab.errors.slice(),
    }));
    return { connected: list.filter((tab) => tab.connected).length, tabs: list };
  }

  function subscribe(listener: (event: LiveEvent) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function command(input: unknown): number | null {
    const parsed = parseLiveCommand(input);
    if (parsed === null) return null;
    const tab = isRecord(input) ? input.tab : undefined;
    if (tab !== undefined && typeof tab !== "string") return null;
    const data = JSON.stringify(outgoing(parsed.kind, parsed.target));
    const targets =
      tab === undefined ? [...sockets.values()] : [sockets.get(tab)].filter((s) => s !== undefined);
    for (const socket of targets) socket.send(data);
    return targets.length;
  }

  return { connect, disconnect, ingest, live, subscribe, command };
}

function outgoing(
  kind: MarkKind,
  target: LiveTarget | null,
): { type: MarkKind; target: LiveTarget | null } {
  return { type: kind, target };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Whether a reactivity socket may connect: from the app's own pages (Origin's host is the
 * request's), or with no Origin (not a browser page) only from this machine.
 */
export function allowStudioSocket(
  origin: string | null,
  host: string,
  address: string | null,
): boolean {
  if (origin === null) return address !== null && LOOPBACK.has(address);
  try {
    return Object.is(new URL(origin).host, host);
  } catch {
    return false;
  }
}
