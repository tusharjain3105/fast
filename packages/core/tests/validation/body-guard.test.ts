import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Elysia } from "elysia";
import { z } from "zod";

import { fastElysiaPlugin } from "../../src/adapters/elysia";
import type { RouteHandler, RouteHandlerContext } from "../../src/router/routes";
import { encode } from "../../src/rpc/codec";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import {
  checkJson,
  checkParsedBody,
  configureJsonGuard,
  DEFAULT_JSON_LIMITS,
  isJsonContainer,
  type JsonLimits,
  parseJsonBody,
} from "../../src/validation/body-guard";
import { route } from "../../src/validation/route";

// PRD-145 task 3: the body guard. Prototype keys and the JSON limits are refused with
// 400 before any schema or handler.

const PROTOTYPE_KEYS = ["__proto__", "constructor", "prototype"];
const NO_LIMITS: JsonLimits = { maxDepth: false, maxKeys: false, maxStringLength: false };

function nested(levels: number): string {
  return "[".repeat(levels) + "]".repeat(levels);
}

function objectWithKeys(count: number): string {
  const entries = Array.from({ length: count }, (_, index) => `"k${index}":${index}`);
  return `{${entries.join(",")}}`;
}

function refusal(text: string, limits: JsonLimits = DEFAULT_JSON_LIMITS): unknown {
  const read = parseJsonBody(text, limits);
  return read.ok ? undefined : read.issue;
}

afterEach(() => configureJsonGuard());

// ---------------------------------------------------------------------------
// Task 3: prototype keys
// ---------------------------------------------------------------------------

describe("parseJsonBody(): prototype keys", () => {
  for (const key of PROTOTYPE_KEYS) {
    it(`${key} at the top level: refused, naming the key`, () => {
      expect(refusal(`{"ok":1,"${key}":{"admin":true}}`)).toEqual({
        path: [key],
        message: `Key "${key}" is not allowed`,
      });
    });

    it(`${key} nested in objects: refused with its path`, () => {
      expect(refusal(`{"user":{"profile":{"${key}":1}}}`)).toMatchObject({
        path: ["user", "profile", key],
      });
    });

    it(`${key} in an object inside an array: refused with the index in its path`, () => {
      expect(refusal(`{"items":[{"a":1},{"${key}":1}]}`)).toMatchObject({
        path: ["items", 1, key],
      });
      expect(refusal(`[[{"${key}":null}]]`)).toMatchObject({ path: [0, 0, key] });
    });

    it(`${key} is refused with every limit off`, () => {
      expect(refusal(`{"a":{"${key}":1}}`, NO_LIMITS)).toMatchObject({ path: ["a", key] });
    });
  }

  it("an escaped __proto__ key is refused too", () => {
    expect(refusal(`{"\\u005f_proto__":1}`)).toMatchObject({ path: ["__proto__"] });
  });

  it("the words as values, or inside longer keys, pass", () => {
    const text = `{"name":"__proto__","kind":["constructor","prototype"],"constructorId":1}`;
    expect(parseJsonBody(text)).toEqual({ ok: true, value: JSON.parse(text) });
  });

  it("malformed JSON is reported as malformed, not as a guard refusal", () => {
    expect(parseJsonBody("{nope")).toMatchObject({ ok: false, malformed: true });
    expect(parseJsonBody(`{"__proto__":1}`)).toMatchObject({ ok: false, malformed: false });
  });
});

// ---------------------------------------------------------------------------
// Task 3: the limits, at, under and over, and their off switches
// ---------------------------------------------------------------------------

describe("parseJsonBody(): nesting depth", () => {
  it("64 levels pass by default, 63 too; 65 is refused", () => {
    expect(parseJsonBody(nested(63)).ok).toBe(true);
    expect(parseJsonBody(nested(64)).ok).toBe(true);
    expect(refusal(nested(65))).toMatchObject({ message: "Nested deeper than 64 levels" });
  });

  it("counts objects and arrays alike, and names where it went too deep", () => {
    const limits = { ...DEFAULT_JSON_LIMITS, maxDepth: 3 };
    expect(parseJsonBody(`{"a":[{"b":1}]}`, limits).ok).toBe(true);
    expect(refusal(`{"a":[{"b":[]}]}`, limits)).toEqual({
      path: ["a", 0, "b"],
      message: "Nested deeper than 3 levels",
    });
  });

  it("a configured depth: at it passes, one over is refused", () => {
    const limits = { ...DEFAULT_JSON_LIMITS, maxDepth: 2 };
    expect(parseJsonBody(nested(1), limits).ok).toBe(true);
    expect(parseJsonBody(nested(2), limits).ok).toBe(true);
    expect(refusal(nested(3), limits)).toMatchObject({ message: "Nested deeper than 2 levels" });
  });

  it("false: 1,000 levels pass", () => {
    expect(parseJsonBody(nested(1000), { ...DEFAULT_JSON_LIMITS, maxDepth: false }).ok).toBe(true);
  });

  it("100,000 levels are refused without overflowing the stack", () => {
    expect(refusal(nested(100_000))).toMatchObject({ message: "Nested deeper than 64 levels" });
    const objects = '{"a":'.repeat(100_000) + "1" + "}".repeat(100_000);
    expect(refusal(objects)).toMatchObject({ message: "Nested deeper than 64 levels" });
  });

  it("100,000 levels with the depth limit off still walk without a stack overflow", () => {
    const deepKey = '{"a":'.repeat(100_000) + '{"__proto__":1}' + "}".repeat(100_000);
    expect(refusal(deepKey, NO_LIMITS)).toMatchObject({
      message: 'Key "__proto__" is not allowed',
    });
    expect(parseJsonBody(nested(100_000), NO_LIMITS).ok).toBe(true);
  });

  it("a primitive body has no depth", () => {
    expect(parseJsonBody("42", { ...DEFAULT_JSON_LIMITS, maxDepth: 1 }).ok).toBe(true);
  });
});

describe("parseJsonBody(): keys per object", () => {
  it("1,000 keys pass by default, 999 too; 1,001 is refused", () => {
    expect(parseJsonBody(objectWithKeys(999)).ok).toBe(true);
    expect(parseJsonBody(objectWithKeys(1000)).ok).toBe(true);
    expect(refusal(objectWithKeys(1001))).toEqual({
      path: [],
      message: "More than 1000 keys in one object",
    });
  });

  it("counts each object on its own, nested ones by their path", () => {
    const limits = { ...DEFAULT_JSON_LIMITS, maxKeys: 2 };
    expect(parseJsonBody(`{"a":{"x":1,"y":2},"b":{"x":1,"y":2}}`, limits).ok).toBe(true);
    expect(refusal(`{"a":[{"x":1,"y":2,"z":3}]}`, limits)).toEqual({
      path: ["a", 0],
      message: "More than 2 keys in one object",
    });
  });

  it("arrays are not objects: a long array passes", () => {
    const limits = { ...DEFAULT_JSON_LIMITS, maxKeys: 2 };
    expect(parseJsonBody("[1,2,3,4,5]", limits).ok).toBe(true);
  });

  it("false: 5,000 keys pass", () => {
    expect(parseJsonBody(objectWithKeys(5000), { ...DEFAULT_JSON_LIMITS, maxKeys: false }).ok).toBe(
      true,
    );
  });
});

describe("parseJsonBody(): string length", () => {
  const MIB = 1_048_576;

  it("1 MiB of characters passes by default, one under too; one over is refused", () => {
    expect(parseJsonBody(JSON.stringify({ s: "x".repeat(MIB - 1) })).ok).toBe(true);
    expect(parseJsonBody(JSON.stringify({ s: "x".repeat(MIB) })).ok).toBe(true);
    expect(refusal(JSON.stringify({ s: "x".repeat(MIB + 1) }))).toEqual({
      path: ["s"],
      message: `String longer than ${MIB} characters`,
    });
  });

  it("a configured length applies to values, array items, keys and a bare string", () => {
    const limits = { ...DEFAULT_JSON_LIMITS, maxStringLength: 3 };
    expect(parseJsonBody(`{"abc":"xyz","l":["abc"]}`, limits).ok).toBe(true);
    expect(refusal(`{"l":["ab","abcd"]}`, limits)).toMatchObject({ path: ["l", 1] });
    expect(refusal(`{"abcd":1}`, limits)).toEqual({
      path: ["abcd"],
      message: "Key longer than 3 characters",
    });
    expect(refusal(`"abcd"`, limits)).toEqual({
      path: [],
      message: "String longer than 3 characters",
    });
  });

  it("false: 3 MiB strings pass", () => {
    const text = JSON.stringify({ s: "x".repeat(3 * MIB) });
    expect(parseJsonBody(text, { ...DEFAULT_JSON_LIMITS, maxStringLength: false }).ok).toBe(true);
  });
});

describe("checkJson(): the walk", () => {
  it("is linear: 200,000 flat items are checked quickly", () => {
    const value = JSON.parse(`[${Array.from({ length: 200_000 }, () => '{"a":"b"}').join(",")}]`);
    const started = performance.now();
    expect(checkJson(value, { ...DEFAULT_JSON_LIMITS })).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("uses the configured limits when none are passed", () => {
    configureJsonGuard({ maxKeys: 1 });
    expect(checkJson({ a: 1, b: 2 })).toMatchObject({ message: "More than 1 keys in one object" });
    configureJsonGuard({ maxKeys: false });
    expect(checkJson({ a: 1, b: 2 })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Task 3: route() and rpc() run the guard before any schema or handler
// ---------------------------------------------------------------------------

function routeContext(text: string, body?: unknown): RouteHandlerContext {
  const url = "http://localhost/api/riffs";
  const request = new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: text,
  });
  return { request, url: new URL(url), params: {}, query: {}, body, locals: {} };
}

describe("route(): the body guard", () => {
  const ran: unknown[] = [];
  const validated: unknown[] = [];
  const spy = z.unknown().refine((value) => {
    validated.push(value);
    return true;
  });
  const handler = route({ body: spy }, ({ body }) => {
    ran.push(body);
    return "ran";
  });

  beforeEach(() => {
    ran.length = 0;
    validated.length = 0;
  });

  it("a body it parses itself: refused 400 with the issue under body, schema and handler not run", async () => {
    const response = (await handler(
      routeContext(`{"a":{"__proto__":{"admin":true}}}`),
    )) as Response;
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await response.json()).toEqual({
      type: "https://fast.dev/errors/validation",
      title: "Unreadable input",
      status: 400,
      issues: [{ path: ["body", "a", "__proto__"], message: 'Key "__proto__" is not allowed' }],
    });
    expect(validated).toEqual([]);
    expect(ran).toEqual([]);
  });

  it("a body another host parsed is guarded too", async () => {
    const text = nested(70);
    const response = (await handler(routeContext(text, JSON.parse(text)))) as Response;
    expect(response.status).toBe(400);
    expect(ran).toEqual([]);
  });

  it("a body that passes reaches the schema and the handler", async () => {
    const text = `{"title":"Riff"}`;
    expect(await handler(routeContext(text, JSON.parse(text)))).toBe("ran");
    expect(ran).toEqual([{ title: "Riff" }]);
  });

  it("follows the configured limits", async () => {
    configureJsonGuard({ maxKeys: 1 });
    const refused = (await handler(routeContext(`{"a":1,"b":2}`))) as Response;
    expect(refused.status).toBe(400);
    configureJsonGuard({ maxKeys: false });
    expect(await handler(routeContext(`{"a":1,"b":2}`))).toBe("ran");
  });
});

describe("rpc(): the body guard", () => {
  const MODULE = "server/guard.server.ts";
  const calls: unknown[] = [];

  beforeEach(() => {
    calls.length = 0;
    _clearRpcRegistry();
    registerRpcModule(MODULE, {
      save: rpc(z.tuple([z.unknown()]), async (value) => {
        calls.push(value);
        return "saved";
      }),
      plain: rpc(async (value: unknown) => {
        calls.push(value);
        return "saved";
      }),
    });
  });

  async function expectUniform(response: Response): Promise<void> {
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, error: "Bad request" });
  }

  function callRaw(name: string, argsJson: string): Promise<Response> {
    return handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: `{"id":${JSON.stringify(rpcId(MODULE, name))},"args":[${argsJson}]}`,
      }),
    );
  }

  for (const name of ["save", "plain"]) {
    for (const key of PROTOTYPE_KEYS) {
      it(`${name}: a ${key} key in an argument answers the uniform 400, the function not called`, async () => {
        const response = await callRaw(name, `{"x":[{"${key}":1}]}`);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ ok: false, error: "Bad request" });
        expect(calls).toEqual([]);
      });
    }

    it(`${name}: an argument past a limit answers the uniform 400`, async () => {
      expect((await callRaw(name, nested(100_000))).status).toBe(400);
      expect((await callRaw(name, objectWithKeys(1001))).status).toBe(400);
      expect(calls).toEqual([]);
    });

    it(`${name}: an argument within the limits is called`, async () => {
      const response = await callRaw(name, JSON.stringify(encode({ title: "Riff" })));
      expect(await response.json()).toEqual({ ok: true, value: "saved" });
      expect(calls).toEqual([{ title: "Riff" }]);
    });
  }

  it("the limits apply to each argument, not the envelope: an argument gets the full depth", async () => {
    expect((await callRaw("plain", nested(64))).status).toBe(200);
    expect((await callRaw("plain", nested(65))).status).toBe(400);
  });

  it("maxStringLength under the function id's length: a short argument is called, a long one refused", async () => {
    configureJsonGuard({ maxStringLength: 8 });
    const short = await callRaw("plain", `"12345678"`);
    expect(await short.json()).toEqual({ ok: true, value: "saved" });
    await expectUniform(await callRaw("plain", `"123456789"`));
    expect(calls).toEqual(["12345678"]);
  });

  it("maxKeys does not count the envelope's own keys", async () => {
    configureJsonGuard({ maxKeys: 1 });
    expect((await callRaw("plain", `{"a":1}`)).status).toBe(200);
    expect((await callRaw("plain", `{"a":1,"b":2}`)).status).toBe(400);
  });

  it("a prototype key in the envelope itself is refused", async () => {
    const id = JSON.stringify(rpcId(MODULE, "plain"));
    for (const key of PROTOTYPE_KEYS) {
      const response = await handleRpcRequest(
        new Request(`http://localhost${RPC_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: `{"id":${id},"args":[1],"${key}":{}}`,
        }),
      );
      await expectUniform(response);
    }
    expect(calls).toEqual([]);
  });

  it("an off switch lets the limit through, never a prototype key", async () => {
    configureJsonGuard({ maxDepth: false });
    expect((await callRaw("plain", nested(100))).status).toBe(200);
    expect((await callRaw("plain", `{"constructor":1}`)).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Task 3 review: the Elysia adapter guards the body Elysia parsed
// ---------------------------------------------------------------------------

describe("fastElysiaPlugin(): the body guard", () => {
  const ran: unknown[] = [];
  const handlers: RouteHandler[] = [
    {
      path: "/items",
      method: "POST",
      handler: ({ body }) => {
        ran.push(body);
        return { got: body };
      },
      filePath: "",
    },
  ];

  function send(body: string, type = "application/json"): Promise<Response> {
    const app = new Elysia().use(fastElysiaPlugin([], [], handlers));
    return app.handle(
      new Request("http://localhost/items", {
        method: "POST",
        headers: { "content-type": type },
        body,
      }),
    );
  }

  beforeEach(() => {
    ran.length = 0;
  });

  for (const key of PROTOTYPE_KEYS) {
    it(`a plain handler: ${key} at any depth is a 400 problem+json, the handler not run`, async () => {
      const response = await send(`{"list":[{"${key}":1}]}`);
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe("application/problem+json");
      expect(await response.json()).toMatchObject({
        title: "Unreadable input",
        issues: [{ path: ["body", "list", 0, key], message: `Key "${key}" is not allowed` }],
      });
      expect(ran).toEqual([]);
    });
  }

  it("a plain handler: over a limit is a 400, 100,000 levels without a crash", async () => {
    expect((await send(nested(65))).status).toBe(400);
    expect((await send(nested(100_000))).status).toBe(400);
    expect((await send(objectWithKeys(1001))).status).toBe(400);
    expect(ran).toEqual([]);
  });

  it("a plain handler: a body inside the limits reaches the handler", async () => {
    const response = await send(`{"title":"constructor"}`);
    expect(await response.json()).toEqual({ got: { title: "constructor" } });
  });
});

// ---------------------------------------------------------------------------
// Task 3 review: only values made from JSON are walked
// ---------------------------------------------------------------------------

describe("checkJson(): values that are not JSON", () => {
  class Point {
    constructor(
      readonly x = 1,
      readonly y = 2,
    ) {}
  }
  const binary = (): unknown[] => [
    new Uint8Array(100_000),
    Buffer.alloc(2000),
    new ArrayBuffer(5000),
    new DataView(new ArrayBuffer(5000)),
    new Blob(["x".repeat(5000)]),
    new FormData(),
    new URLSearchParams("a=1"),
    new Point(),
  ];

  it("a typed array, Buffer, Blob, FormData or class instance is not walked", () => {
    for (const value of binary()) {
      expect(isJsonContainer(value)).toBe(false);
      expect(checkJson(value, { ...DEFAULT_JSON_LIMITS, maxKeys: 1 })).toBeUndefined();
      expect(checkParsedBody(value)).toBeUndefined();
    }
  });

  it("nested inside an object, they are skipped too", () => {
    expect(checkJson({ file: Buffer.alloc(2000), at: new Uint8Array(3000) })).toBeUndefined();
  });

  it("plain objects, null-prototype objects and arrays are walked", () => {
    expect(isJsonContainer({})).toBe(true);
    expect(isJsonContainer(Object.create(null))).toBe(true);
    expect(isJsonContainer([])).toBe(true);
    expect(checkJson(JSON.parse(objectWithKeys(1001)))).toMatchObject({ path: [] });
  });
});

describe("checkParsedBody(): the memo of checked bodies", () => {
  it("a body that passed looser limits is checked again under stricter ones", () => {
    configureJsonGuard({ maxKeys: false });
    const read = parseJsonBody(`{"a":1,"b":2,"c":3}`);
    expect(read.ok).toBe(true);
    const body = (read as { value: unknown }).value;
    expect(checkParsedBody(body)).toBeUndefined();
    configureJsonGuard({ maxKeys: 2 });
    expect(checkParsedBody(body)).toMatchObject({ message: "More than 2 keys in one object" });
    configureJsonGuard({ maxKeys: false });
    expect(checkParsedBody(body)).toBeUndefined();
  });
});

describe("route(): a body another host read from a request that is not JSON", () => {
  it("a binary body reaches the schema and handler unguarded", async () => {
    const handler = route({ body: z.instanceof(Uint8Array) }, ({ body }) => body.length);
    const request = new Request("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(100_000),
    });
    const ctx: RouteHandlerContext = {
      request,
      url: new URL(request.url),
      params: {},
      query: {},
      body: new Uint8Array(100_000),
      locals: {},
    };
    configureJsonGuard({ maxKeys: 1, maxStringLength: 1 });
    expect(await handler(ctx)).toBe(100_000);
  });
});

describe("fastElysiaPlugin(): bodies that are not JSON", () => {
  const got: unknown[] = [];
  const handlers: RouteHandler[] = [
    {
      path: "/upload",
      method: "POST",
      handler: ({ body }) => {
        got.push(body);
        return { ok: true };
      },
      filePath: "",
    },
  ];

  function send(body: BodyInit, type: string): Promise<Response> {
    const app = new Elysia().use(fastElysiaPlugin([], [], handlers));
    return app.handle(
      new Request("http://localhost/upload", {
        method: "POST",
        headers: { "content-type": type },
        body,
      }),
    );
  }

  beforeEach(() => {
    got.length = 0;
  });

  it("an application/octet-stream body reaches the handler", async () => {
    const response = await send(new Uint8Array(100_000), "application/octet-stream");
    expect(response.status).toBe(200);
    expect(got).toHaveLength(1);
  });

  it("a text/plain body over maxStringLength reaches the handler", async () => {
    configureJsonGuard({ maxStringLength: 10 });
    const response = await send("x".repeat(5000), "text/plain");
    expect(response.status).toBe(200);
    expect(got).toEqual(["x".repeat(5000)]);
  });

  it("JSON is still refused", async () => {
    const response = await send(`{"__proto__":1}`, "application/json");
    expect(response.status).toBe(400);
    expect(got).toEqual([]);
  });
});
