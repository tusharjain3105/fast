import { afterEach, describe, expect, it } from "bun:test";

import { z } from "zod";

import type { RouteHandlerContext } from "../../src/router/routes";
import { encode } from "../../src/rpc/codec";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { checkParsedBody } from "../../src/validation/body-guard";
import {
  configureValidation,
  inputSchemasEnabled,
  responseSchemasEnabled,
  validationSetting,
} from "../../src/validation/mode";
import { route } from "../../src/validation/route";

// PRD-145 task 4: validation: false ignores every schema, { responses: false } skips
// response schemas alone; "required" and "optional" run schemas where they are given.

afterEach(() => configureValidation());

function postJson(
  body: unknown,
  url = "http://localhost/api/riffs?limit=500",
): RouteHandlerContext {
  const parsed = new URL(url);
  return {
    request: new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    url: parsed,
    params: { id: "x" },
    query: Object.fromEntries(parsed.searchParams),
    body,
    locals: {},
  };
}

const Draft = z.object({ title: z.string().min(1) });
const Row = z.object({ id: z.string() });

const create = route(
  { body: Draft, query: z.object({ limit: z.coerce.number().max(100) }) },
  ({ body, query }) => ({ body, query }),
);
const me = route({ response: Row }, () => ({ id: "u1", passwordHash: "secret" }) as never);

// ---------------------------------------------------------------------------
// Task 4: the setting
// ---------------------------------------------------------------------------

describe("configureValidation(): the setting", () => {
  it("defaults to required with response schemas on", () => {
    expect(validationSetting()).toEqual({ mode: "required", responses: true });
    expect(inputSchemasEnabled()).toBe(true);
    expect(responseSchemasEnabled()).toBe(true);
  });

  it("false turns off input and response schemas; responses: false only the latter", () => {
    configureValidation({ mode: false });
    expect([inputSchemasEnabled(), responseSchemasEnabled()]).toEqual([false, false]);
    configureValidation({ responses: false });
    expect([inputSchemasEnabled(), responseSchemasEnabled()]).toEqual([true, false]);
    configureValidation({ mode: "optional" });
    expect([inputSchemasEnabled(), responseSchemasEnabled()]).toEqual([true, true]);
  });
});

describe("route(): under each setting", () => {
  it("optional: schemas run where given", async () => {
    configureValidation({ mode: "optional" });
    const result = await create(postJson({ title: "" }));
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(422);
  });

  it("false: input schemas are ignored, the handler gets the raw input", async () => {
    configureValidation({ mode: false });
    // The types promise the schema's output; under false the handler gets the raw input.
    const result: unknown = await create(postJson({ title: "" }));
    expect(result).toEqual({ body: { title: "" }, query: { limit: "500" } });
  });

  it("false: the response is sent as returned", async () => {
    configureValidation({ mode: false });
    const sent: unknown = await me(postJson({}));
    expect(sent).toEqual({ id: "u1", passwordHash: "secret" });
  });

  it("responses: false: input is still checked, the response is not", async () => {
    configureValidation({ responses: false });
    const sent: unknown = await me(postJson({}));
    expect(sent).toEqual({ id: "u1", passwordHash: "secret" });
    const result = await create(postJson({ title: "" }));
    expect((result as Response).status).toBe(422);
  });

  it("the default strips the response to its declared fields", async () => {
    expect(await me(postJson({}))).toEqual({ id: "u1" });
  });

  it("false: the body guard still refuses a prototype key", () => {
    configureValidation({ mode: false });
    expect(checkParsedBody(JSON.parse('{"__proto__": {"x": 1}}'))).toBeDefined();
  });
});

describe("rpc(schema, fn): under each setting", () => {
  const seen: unknown[] = [];
  const named = rpc(z.tuple([z.string().trim().min(1)]), async (title) => {
    seen.push(title);
    return title;
  });

  it("false: a server-side call skips the schema", async () => {
    configureValidation({ mode: false });
    expect(await named("")).toBe("");
  });

  it("false: the endpoint skips the schema", async () => {
    configureValidation({ mode: false });
    _clearRpcRegistry();
    registerRpcModule("server/x.server.ts", { named });
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: rpcId("server/x.server.ts", "named"), args: [encode(" ")] }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, value: " " });
    _clearRpcRegistry();
  });

  it("optional: the schema still runs", async () => {
    configureValidation({ mode: "optional" });
    await expect(named("")).rejects.toThrow();
  });
});
