import type { ServerWebSocket } from "bun";

import { isHttpError } from "../../core/src/server/http-error";
import type { ServerSocket, SocketDefinition, UpgradeContext } from "../../core/src/socket/define";
import { _joinTopic } from "../../core/src/socket/publish";
import { validateStandard } from "../../core/src/socket/standard-schema";
import { parseJsonBody } from "../../core/src/validation/body-guard";
import { safeInvoke, type WsPhase } from "./ws-augment";

/** `ws.data` for a connection to a route's socket export. */
export interface UserSocketData {
  isUserWS: true;
  path: string;
  /** The module exporting `socket`, as the route table names it. */
  file: string;
  /** What `upgrade` returned. */
  data: unknown;
  _pingInterval?: ReturnType<typeof setInterval>;
  _updatePong?: () => void;
}

type AnySocket = SocketDefinition<unknown, unknown, unknown>;

export type UpgradeOutcome = { ok: true; data: unknown } | { ok: false; response: Response };

export type IncomingOutcome = { ok: true; value: unknown } | { ok: false; issues: string[] };

export function readSocketDefinition(module: Record<string, unknown>, file: string): AnySocket {
  const value = module.socket;
  if (value === null || typeof value !== "object") {
    throw new Error(
      `${file} exports socket, but not as an object. Use export const socket = defineSocket({ ... }).`,
    );
  }
  return value as AnySocket;
}

export async function runUpgrade(
  definition: AnySocket,
  ctx: UpgradeContext,
  onError: (error: unknown) => void,
): Promise<UpgradeOutcome> {
  const upgrade = definition.upgrade;
  if (upgrade === undefined) return { ok: true, data: undefined };
  try {
    return { ok: true, data: await upgrade(ctx) };
  } catch (error) {
    if (isHttpError(error)) {
      return { ok: false, response: new Response(error.message, { status: error.status }) };
    }
    onError(error);
    return { ok: false, response: new Response("WebSocket upgrade failed", { status: 500 }) };
  }
}

/**
 * Whether the middleware chain let a socket upgrade through: the hook accepted it
 * and the chain answered 2xx, which a middleware wrapping next()'s response keeps.
 */
export function admitsUpgrade(response: Response, hookAccepted: boolean): boolean {
  return hookAccepted && response.status >= 200 && response.status < 300;
}

export async function decodeIncoming(
  definition: AnySocket,
  raw: string | Buffer,
): Promise<IncomingOutcome> {
  const text = typeof raw === "string" ? raw : raw.toString("utf8");
  const read = parseJsonBody(text);
  if (!read.ok && read.malformed) {
    // Without a schema a text frame that is not JSON is still a message.
    if (definition.receive === undefined) return { ok: true, value: text };
    return { ok: false, issues: ["message is not JSON"] };
  }
  // The body guard (PRD-145 FR4) refuses a message as a failed schema would, with or
  // without one.
  if (!read.ok) return { ok: false, issues: [read.issue.message] };
  if (definition.receive === undefined) return { ok: true, value: read.value };
  const result = await validateStandard(definition.receive, read.value);
  return result.ok ? { ok: true, value: result.value } : { ok: false, issues: result.issues };
}

export function encodeOutgoing(definition: AnySocket, message: unknown): string {
  const schema = definition.send;
  if (schema !== undefined) {
    const result = schema["~standard"].validate(message);
    if (result instanceof Promise) {
      throw new TypeError("A socket send schema must validate synchronously: ws.send cannot wait.");
    }
    if (result.issues !== undefined) {
      const detail = result.issues.map((issue) => issue.message).join("; ");
      throw new TypeError(`Outgoing socket message failed the send schema: ${detail}`);
    }
  }
  return JSON.stringify(message);
}

export function createServerSocket(
  raw: ServerWebSocket<UserSocketData>,
  publishFrame: (topic: string, frame: string) => void,
  definition: AnySocket,
): ServerSocket<unknown, unknown> {
  return {
    get data(): unknown {
      return raw.data.data;
    },
    send(message): void {
      raw.send(encodeOutgoing(definition, message));
    },
    join(topic): void {
      raw.subscribe(topic);
      _joinTopic(topic, raw.data.file, (message) => encodeOutgoing(definition, message));
    },
    leave(topic): void {
      raw.unsubscribe(topic);
    },
    // raw.publish skips this socket; the server's publish reaches everyone.
    broadcast(topic, message): void {
      raw.publish(topic, encodeOutgoing(definition, message));
    },
    broadcastAll(topic, message): void {
      publishFrame(topic, encodeOutgoing(definition, message));
    },
    close(code, reason): void {
      raw.close(code, reason);
    },
  };
}

/** 1011: the server hit an unexpected condition. The reason never carries the error text. */
const INTERNAL_ERROR = 1011;

/**
 * Runs a socket callback so a throw drops that connection, never the server. A
 * client left on an open socket with a broken handler behind it would wait forever.
 * A throwing `close` is only reported: the connection is already going.
 */
export async function guardSocket(
  phase: WsPhase,
  raw: { close(code?: number, reason?: string): void },
  run: () => unknown,
  report: (error: unknown, phase: WsPhase) => void,
): Promise<void> {
  await safeInvoke(phase, run, (error) => {
    report(error, phase);
    if (Object.is(phase, "close")) return;
    try {
      raw.close(INTERNAL_ERROR, "Internal error");
    } catch {
      // Already closed by the peer; nothing left to drop.
    }
  });
}
