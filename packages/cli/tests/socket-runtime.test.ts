import { describe, expect, it } from "bun:test";

import { error } from "../../core/src/server/http-error";
import { defineSocket, type SocketDefinition } from "../../core/src/socket/define";
import { _setPublisher, publish } from "../../core/src/socket/publish";
import type { StandardSchemaV1 } from "../../core/src/socket/standard-schema";
import {
  admitsUpgrade,
  createServerSocket,
  decodeIncoming,
  encodeOutgoing,
  guardSocket,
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

const ctx = {
  request: new Request("http://localhost/chat"),
  url: new URL("http://localhost/chat"),
  params: {},
  query: {},
  locals: {},
};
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

  it("the body guard refuses a prototype key or a deep frame, with or without a schema", async () => {
    for (const definition of [asAny(defineSocket({})), asAny(defineSocket({ receive: text }))]) {
      expect(await decodeIncoming(definition, '{"text":"hi","x":{"__proto__":{}}}')).toEqual({
        ok: false,
        issues: ['Key "__proto__" is not allowed'],
      });
      expect(await decodeIncoming(definition, "[".repeat(100_000) + "]".repeat(100_000))).toEqual({
        ok: false,
        issues: ["Nested deeper than 64 levels"],
      });
    }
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

describe("createServerSocket(): join registers the socket's send for publish() (PRD-88)", () => {
  it("makes publish() refuse a message the joined socket's send schema refuses", () => {
    const frames: string[] = [];
    _setPublisher((_topic, frame) => frames.push(frame));
    const raw = {
      data: { isUserWS: true, path: "/chat", file: "routes/chat.tsx", data: undefined },
      subscribe: () => undefined,
    } as unknown as import("bun").ServerWebSocket<UserSocketData>;
    const textOnly: StandardSchemaV1<{ text: string }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) =>
          typeof (value as { text?: unknown }).text === "string"
            ? { value: value as { text: string } }
            : { issues: [{ message: "text must be a string" }] },
      },
    };
    const ws = createServerSocket(raw, () => undefined, asAny(defineSocket({ send: textOnly })));
    ws.join("prd88-room");
    expect(publish("prd88-room", { text: "hi" })).toBe(true);
    expect(() => publish("prd88-room", { text: 1 })).toThrow(/text must be a string/);
    expect(frames).toEqual(['{"text":"hi"}']);
    _setPublisher(null);
  });
});

describe("readSocketDefinition() - the socket export", () => {
  it("names the file when socket is not an object", () => {
    expect(() => readSocketDefinition({ socket: 1 }, "routes/chat.tsx")).toThrow(
      /routes\/chat\.tsx/,
    );
  });
});

describe("guardSocket() - a throwing callback drops the connection", () => {
  function fakeSocket(): {
    closes: [number | undefined, string | undefined][];
    close: (code?: number, reason?: string) => void;
  } {
    const closes: [number | undefined, string | undefined][] = [];
    return { closes, close: (code, reason) => closes.push([code, reason]) };
  }

  it("closes with 1011 and a generic reason when open throws", async () => {
    const raw = fakeSocket();
    const seen: unknown[] = [];
    await guardSocket(
      "open",
      raw,
      () => {
        throw new Error("secret db password in here");
      },
      (e) => seen.push(e),
    );
    expect(raw.closes).toEqual([[1011, "Internal error"]]);
    expect(seen).toHaveLength(1);
  });

  it("closes with 1011 when message handling rejects", async () => {
    const raw = fakeSocket();
    await guardSocket(
      "message",
      raw,
      () => Promise.reject(new Error("x")),
      () => {},
    );
    expect(raw.closes).toEqual([[1011, "Internal error"]]);
  });

  it("does not close again when close itself throws", async () => {
    const raw = fakeSocket();
    const seen: unknown[] = [];
    await guardSocket(
      "close",
      raw,
      () => {
        throw new Error("x");
      },
      (e) => seen.push(e),
    );
    expect(raw.closes).toEqual([]);
    expect(seen).toHaveLength(1);
  });

  it("leaves a healthy connection open", async () => {
    const raw = fakeSocket();
    await guardSocket(
      "open",
      raw,
      () => {},
      () => {},
    );
    expect(raw.closes).toEqual([]);
  });

  it("survives a close() that throws on an already-closed socket", async () => {
    const seen: unknown[] = [];
    const raw = {
      close(): void {
        throw new Error("already closed");
      },
    };
    await guardSocket(
      "open",
      raw,
      () => {
        throw new Error("x");
      },
      (e) => seen.push(e),
    );
    expect(seen).toHaveLength(1);
  });
});

describe("admitsUpgrade() - the middleware chain's answer to a socket upgrade", () => {
  it("admits the proceed response itself", () => {
    expect(admitsUpgrade(new Response(null, { status: 204 }), true)).toBe(true);
  });

  it("admits a wrapper a middleware built from next()", () => {
    const proceed = new Response(null, { status: 204 });
    const wrapped = new Response(proceed.body, proceed);
    wrapped.headers.set("X-Wrapped", "1");
    expect(admitsUpgrade(wrapped, true)).toBe(true);
  });

  it("refuses when a middleware answered with a non-2xx response", () => {
    expect(admitsUpgrade(new Response("Forbidden", { status: 403 }), true)).toBe(false);
  });

  it("refuses when the chain never reached the upgrade hook", () => {
    expect(admitsUpgrade(new Response("ok", { status: 200 }), false)).toBe(false);
  });
});
