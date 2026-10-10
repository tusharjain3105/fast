import { describe, expect, it } from "bun:test";

import { error } from "../../core/src/server/http-error";
import { defineSocket, type SocketDefinition } from "../../core/src/socket/define";
import type { StandardSchemaV1 } from "../../core/src/socket/standard-schema";
import {
  createServerSocket,
  decodeIncoming,
  encodeOutgoing,
  readSocketDefinition,
  runUpgrade,
  type UserSocketData,
} from "../src/socket-runtime";

const text: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value) {
      const candidate = (value as { text?: unknown } | null)?.text;
      return typeof candidate === "string"
        ? { value: { text: candidate } }
        : { issues: [{ message: "text must be a string" }] };
    },
  },
};

const ctx = { request: new Request("http://localhost/chat"), params: {}, query: {}, locals: {} };
// The runtime handles every socket as untyped; the fixtures are typed only where they are written.
const asAny = (definition: object): SocketDefinition<unknown, unknown, unknown> =>
  definition as SocketDefinition<unknown, unknown, unknown>;

describe("runUpgrade() - the upgrade hook", () => {
  it("accepts with undefined data when there is no hook", async () => {
    expect(await runUpgrade(asAny(defineSocket({})), ctx, () => {})).toEqual({
      ok: true,
      data: undefined,
    });
  });

  it("passes the hook's return value on as data", async () => {
    const definition = defineSocket({ upgrade: async () => ({ name: "ada" }) });
    expect(await runUpgrade(asAny(definition), ctx, () => {})).toEqual({
      ok: true,
      data: { name: "ada" },
    });
  });

  it("refuses with the status and message of a thrown error()", async () => {
    const definition = defineSocket({
      upgrade(): never {
        throw error(401, "Sign in first");
      },
    });
    const outcome = await runUpgrade(asAny(definition), ctx, () => {});
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.response.status).toBe(401);
    expect(await outcome.response.text()).toBe("Sign in first");
  });

  it("answers 500 and reports any other throw", async () => {
    const seen: unknown[] = [];
    const definition = defineSocket({
      upgrade(): never {
        throw new Error("db down");
      },
    });
    const outcome = await runUpgrade(asAny(definition), ctx, (e) => seen.push(e));
    expect(outcome.ok ? 0 : outcome.response.status).toBe(500);
    expect(seen).toHaveLength(1);
  });
});

describe("decodeIncoming() - client to server frames", () => {
  it("parses JSON without a schema and passes non-JSON text through", async () => {
    const plain = asAny(defineSocket({}));
    expect(await decodeIncoming(plain, '{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(await decodeIncoming(plain, "hello")).toEqual({ ok: true, value: "hello" });
  });

  it("validates against receive", async () => {
    const typed = asAny(defineSocket({ receive: text }));
    expect(await decodeIncoming(typed, '{"text":"hi"}')).toEqual({
      ok: true,
      value: { text: "hi" },
    });
    expect(await decodeIncoming(typed, '{"text":1}')).toEqual({
      ok: false,
      issues: ["text must be a string"],
    });
    expect(await decodeIncoming(typed, "nope")).toEqual({
      ok: false,
      issues: ["message is not JSON"],
    });
  });

  it("decodes a binary frame as UTF-8 text", async () => {
    expect(await decodeIncoming(asAny(defineSocket({})), Buffer.from('{"b":2}'))).toEqual({
      ok: true,
      value: { b: 2 },
    });
  });
});

describe("encodeOutgoing() - server to client frames", () => {
  it("JSON-encodes, checking the send schema", () => {
    const typed = asAny(defineSocket({ send: text }));
    expect(encodeOutgoing(typed, { text: "hi" })).toBe('{"text":"hi"}');
    expect(() => encodeOutgoing(typed, { text: 1 })).toThrow(/text must be a string/);
  });

  it("refuses an async send schema, which ws.send cannot wait for", () => {
    const slow: StandardSchemaV1<string> = {
      "~standard": {
        version: 1,
        vendor: "t",
        validate: async (value) => ({ value: String(value) }),
      },
    };
    expect(() => encodeOutgoing(asAny(defineSocket({ send: slow })), "x")).toThrow(/synchronously/);
  });
});

describe("createServerSocket() - the handler's socket", () => {
  it("routes send, broadcast and broadcastAll to the right Bun calls", () => {
    const calls: string[] = [];
    const raw = {
      data: { isUserWS: true, path: "/chat", file: "chat.tsx", data: { name: "ada" } },
      send: (frame: string) => calls.push(`send ${frame}`),
      subscribe: (topic: string) => calls.push(`join ${topic}`),
      unsubscribe: (topic: string) => calls.push(`leave ${topic}`),
      publish: (topic: string, frame: string) => calls.push(`others ${topic} ${frame}`),
      close: () => calls.push("close"),
    } as unknown as import("bun").ServerWebSocket<UserSocketData>;
    const ws = createServerSocket(
      raw,
      (topic, frame) => calls.push(`all ${topic} ${frame}`),
      asAny(defineSocket({})),
    );
    ws.join("room");
    ws.send({ a: 1 });
    ws.broadcast("room", { b: 2 });
    ws.broadcastAll("room", { c: 3 });
    expect(ws.data).toEqual({ name: "ada" });
    expect(calls).toEqual(["join room", 'send {"a":1}', 'others room {"b":2}', 'all room {"c":3}']);
  });
});

describe("readSocketDefinition() - the socket export", () => {
  it("names the file when socket is not an object", () => {
    expect(() => readSocketDefinition({ socket: 1 }, "pages/chat.tsx")).toThrow(/pages\/chat\.tsx/);
  });
});
