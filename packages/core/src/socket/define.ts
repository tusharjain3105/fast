import type { RouteParams } from "../router/match-path";
import type { Locals } from "../server";
import type { StandardSchemaV1 } from "./standard-schema";

export interface UpgradeContext {
  request: Request;
  url: URL;
  params: RouteParams;
  query: Record<string, string>;
  locals: Locals;
}

/** The socket a handler receives. Messages are JSON on the wire. */
export interface ServerSocket<Out, Data> {
  /** Whatever `upgrade` returned for this connection. */
  readonly data: Data;
  send(message: Out): void;
  join(topic: string): void;
  leave(topic: string): void;
  /** Everyone in the topic except this socket. */
  broadcast(topic: string, message: Out): void;
  /** Everyone in the topic, this socket included. */
  broadcastAll(topic: string, message: Out): void;
  close(code?: number, reason?: string): void;
}

export interface SocketDefinition<In = unknown, Out = unknown, Data = undefined> {
  /** Validates client to server messages; a failure is answered and never reaches `message`. */
  receive?: StandardSchemaV1<unknown, In>;
  /** Checks server to client messages before they are sent. Must validate synchronously. */
  send?: StandardSchemaV1<Out, unknown>;
  /** Runs before the upgrade. Throw `error(401)` to refuse; the return value becomes `ws.data`. */
  upgrade?: (ctx: UpgradeContext) => Data | Promise<Data>;
  open?: (ws: ServerSocket<Out, Data>) => void | Promise<void>;
  message?: (ws: ServerSocket<Out, Data>, message: In) => void | Promise<void>;
  close?: (ws: ServerSocket<Out, Data>, code: number, reason: string) => void | Promise<void>;
  /** Type-only: lets `socket(path)` in the browser read both message types from `typeof socket`. */
  readonly "~types"?: { readonly receive: In; readonly send: Out };
}

/**
 * A message type with no schema: `receive: typed<{ text: string }>()` types the messages and
 * leaves `ws.data` inferred from `upgrade`. Nothing is checked at run time.
 *
 * @example export const socket = defineSocket({ receive: typed<{ text: string }>(), send: typed<Line>() });
 */
export function typed<T>(): StandardSchemaV1<T, T> {
  return {
    "~standard": { version: 1, vendor: "fast", validate: (value) => ({ value: value as T }) },
  };
}

/** What a socket export sends, for `.fast/routes.d.ts`'s `TopicMap`. */
export type _SocketSend<S> = S extends { readonly "~types"?: { readonly send: infer Out } }
  ? Out
  : unknown;

export function defineSocket<In = unknown, Out = unknown, Data = undefined>(
  definition: SocketDefinition<In, Out, Data>,
): SocketDefinition<In, Out, Data> {
  return definition;
}
