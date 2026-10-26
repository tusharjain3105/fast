import { describe, expect, it } from "bun:test";

import { routeHandlerInputs, rpcInputs } from "../src/endpoint-inputs";

// PRD-145 task 4: what a route handler or server function takes as input, read from its
// source, so `validation: "required"` can name each one that takes input without a schema.

const ROUTE = `import { route } from "@fast/core/server";\n`;
const RPC = `import { rpc } from "@fast/core/server";\n`;

function reads(source: string): Record<string, unknown> {
  return Object.fromEntries(
    routeHandlerInputs("routes/api/x.ts", source).map((handler) => [
      handler.name,
      handler.unknown === undefined ? handler.unchecked : `unknown: ${handler.unknown}`,
    ]),
  );
}

// ---------------------------------------------------------------------------
// Task 4: route handlers
// ---------------------------------------------------------------------------

describe("routeHandlerInputs(): each part read by destructuring", () => {
  it("names body, query, params and headers when destructured", () => {
    expect(
      reads(
        `export function POST({ body }) { return body; }
export async function GET({ query, url }) { return query.q; }
export const PUT = ({ params: { id } }) => id;
export const PATCH = async function ({ headers, locals }) { return headers; };
export function DELETE({ body: input, query = {} }) { return [input, query]; }`,
      ),
    ).toEqual({
      POST: ["body"],
      GET: ["query"],
      PUT: ["params"],
      PATCH: ["headers"],
      DELETE: ["body", "query"],
    });
  });

  it("reads nothing from a handler with no parameter or only request, url and locals", () => {
    expect(
      reads(
        `export function GET() { return 1; }
export const POST = async ({ request, url, locals }) => [request.method, url, locals];
export const PUT = () => new Response("ok");`,
      ),
    ).toEqual({ GET: [], POST: [], PUT: [] });
  });
});

describe("routeHandlerInputs(): each part read through ctx.x", () => {
  it("names the parts a ctx parameter reads", () => {
    expect(
      reads(
        `export async function POST(ctx) { return save(ctx.body); }
export function GET(ctx: Ctx) { return ctx.query.limit + (ctx as Ctx).params.id; }
export const PUT = (c) => { const { headers, url } = c; return headers; };
export const PATCH = (ctx) => ctx?.body;`,
      ),
    ).toEqual({
      POST: ["body"],
      GET: ["query", "params"],
      PUT: ["headers"],
      PATCH: ["body"],
    });
  });

  it("reads nothing when ctx is only used for request, url and locals", () => {
    expect(
      reads(
        `export function GET(ctx) { return [ctx.url.pathname, ctx.request.method, ctx.locals.user]; }`,
      ),
    ).toEqual({ GET: [] });
  });

  it("cannot tell what a handler reads when it passes ctx on whole", () => {
    expect(
      reads(
        `export function GET(ctx) { return helper(ctx); }
export function POST(ctx) { return { ...ctx }; }
export function PUT(ctx) { return ctx[key]; }
export function PATCH({ ...rest }) { return send(rest); }`,
      ),
    ).toEqual({
      GET: "unknown: passes its context to helper()",
      POST: "unknown: uses its context as a whole",
      PUT: "unknown: reads its context with a computed key",
      PATCH: "unknown: passes its context to send()",
    });
  });

  it("follows a rest element that is only read by name", () => {
    expect(reads(`export function POST({ request, ...rest }) { return rest.body; }`)).toEqual({
      POST: ["body"],
    });
  });
});

describe("routeHandlerInputs(): the body read through the request", () => {
  it("counts json(), text(), formData(), arrayBuffer(), blob() and request.body as body", () => {
    expect(
      reads(
        `export async function POST({ request }) { return request.json(); }
export async function PUT(ctx) { return (await ctx.request.formData()).get("x"); }
export async function PATCH({ request: req }) { const r = req; return r.text(); }
export const DELETE = async (ctx) => { const { arrayBuffer } = ctx.request; return 1; };
export const OPTIONS = async ({ request }) => request.body;
export async function HEAD(ctx) { const req = ctx.request; return req.blob(); }`,
      ),
    ).toEqual({
      POST: ["body"],
      PUT: ["body"],
      PATCH: ["body"],
      DELETE: ["body"],
      OPTIONS: ["body"],
      HEAD: ["body"],
    });
  });

  it("does not count request.headers, the URL or the method", () => {
    expect(
      reads(
        `export function GET({ request, url }) { return [request.headers.get("authorization"), url.searchParams.get("q"), request.method]; }
export function POST(ctx) { return new URL(ctx.request.url).searchParams.get("utm"); }`,
      ),
    ).toEqual({ GET: [], POST: [] });
  });

  it("names a body read through the request in a route() without a body schema", () => {
    expect(
      reads(
        `${ROUTE}export const POST = route({ query: Q }, async ({ request }) => request.json());`,
      ),
    ).toEqual({ POST: ["body"] });
  });
});

describe("routeHandlerInputs(): export forms", () => {
  it("resolves a local function exported under a method name", () => {
    expect(
      reads(
        `function create({ body }) { return body; }
const list = (ctx) => ctx.query;
export { create as POST, list as GET };
export const PUT = create;`,
      ),
    ).toEqual({ POST: ["body"], GET: ["query"], PUT: ["body"] });
  });

  it("cannot tell what an imported or factory-built handler reads", () => {
    expect(
      reads(
        `import { handler } from "./auth";
export { handler as GET };
export const POST = withAuth(({ body }) => body);
export { PUT } from "./elsewhere";`,
      ),
    ).toEqual({
      GET: "unknown: is imported from ./auth",
      POST: "unknown: is built by withAuth()",
      PUT: "unknown: is re-exported from ./elsewhere",
    });
  });

  it("reads nothing from Fast's sse(), which hands its handler no input", () => {
    expect(
      reads(
        `import { sse } from "@fast/core/server";
export const GET = sse(async (emit, { lastEventId }) => () => {});`,
      ),
    ).toEqual({ GET: [] });
  });

  it("ignores exports that are not methods", () => {
    expect(
      reads(`export default function Page({ params }) { return params; }
export function loader({ params }) { return params; }
export const helper = ({ body }) => body;`),
    ).toEqual({});
  });
});

describe("routeHandlerInputs(): route() handlers", () => {
  it("passes the parts route() has schemas for, and names the rest", () => {
    expect(
      reads(
        `${ROUTE}export const POST = route({ body: Draft }, ({ body }) => body);
export const PUT = route({ body: Draft }, ({ body, params }) => [params.id, body]);
export const GET = route({ query: Q, params: P, headers: H }, (ctx) => [ctx.query, ctx.params, ctx.headers]);
export const PATCH = route({ response: Out }, ({ body }) => body);
export const DELETE = route({ params: P }, () => 1);`,
      ),
    ).toEqual({ POST: [], PUT: ["params"], GET: [], PATCH: ["body"], DELETE: [] });
  });

  it("records the schemas a route() declares", () => {
    const [post] = routeHandlerInputs(
      "x.ts",
      `${ROUTE}export const POST = route({ body: Draft, "query": Q, response: R }, h);`,
    );
    expect(post?.schemas).toEqual(["body", "query"]);
    expect(post?.unchecked).toEqual([]);
    expect(post?.unknown).toBeUndefined();
  });

  it("trusts a route() whose handler cannot be read: it has schemas", () => {
    expect(
      reads(
        `${ROUTE}import * as fast from "@fast/core/server";
export const POST = route({ body: Draft }, (ctx) => save(ctx));
export const GET = fast.route({ query: Q }, handler);`,
      ),
    ).toEqual({ POST: [], GET: [] });
  });

  it("does not trust an unreadable handler in a route() with no input schema", () => {
    expect(
      reads(
        `${ROUTE}import { imported } from "./h";
export const POST = route({}, helper);
export const PUT = route({ response: Out }, (ctx) => save(ctx));
export const GET = route({}, imported);
export const PATCH = route({}, wrap(() => 1));`,
      ),
    ).toEqual({
      POST: "unknown: has no input schema in route(), and its handler cannot be read",
      PUT: "unknown: has no input schema in route(), and its handler passes its context to save()",
      GET: "unknown: has no input schema in route(), and its handler is imported from ./h",
      PATCH: "unknown: has no input schema in route(), and its handler is built by wrap()",
    });
  });

  it("treats a spread in the schemas as covering every part", () => {
    expect(
      reads(`${ROUTE}export const POST = route({ ...schemas }, ({ body, query }) => 1);`),
    ).toEqual({
      POST: [],
    });
  });

  it("does not take a route() from another module for Fast's", () => {
    expect(
      reads(`import { route } from "./mine";\nexport const POST = route({}, ({ body }) => body);`),
    ).toEqual({
      POST: "unknown: is built by route()",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 4: server functions
// ---------------------------------------------------------------------------

describe("rpcInputs(): arity as written", () => {
  it("names the rpc() exports that take arguments and whether they have a schema", () => {
    expect(
      rpcInputs(
        "server/riffs.server.ts",
        `${RPC}export const list = rpc(async () => []);
export const create = rpc(async (draft: Draft) => draft);
export const search = rpc(async function (q = "", ...tags) { return []; });
export const remove = rpc(z.tuple([z.uuid()]), async (id) => id);
const local = rpc(async (x) => x);
export { local as renamed };
export default rpc(async (a, b) => a + b);
export const notRpc = async (x) => x;`,
      ),
    ).toEqual([
      { name: "list", takesArguments: false, hasSchema: false },
      { name: "create", takesArguments: true, hasSchema: false },
      { name: "search", takesArguments: true, hasSchema: false },
      { name: "remove", takesArguments: true, hasSchema: true },
      { name: "renamed", takesArguments: true, hasSchema: false },
      { name: "default", takesArguments: true, hasSchema: false },
    ]);
  });

  it("a function that reads arguments takes arguments", () => {
    expect(
      rpcInputs(
        "s.server.ts",
        `${RPC}export const a = rpc(async function () { return arguments[0]; });
export const b = rpc(async function () { return [1].map(function () { return arguments.length; }); });`,
      ),
    ).toEqual([
      { name: "a", takesArguments: true, hasSchema: false },
      { name: "b", takesArguments: false, hasSchema: false },
    ]);
  });

  it("resolves a local function and treats an unreadable one as taking arguments", () => {
    expect(
      rpcInputs(
        "s.server.ts",
        `import { rpc as serverFn } from "@fast/core";
import { impl } from "./impl";
async function none() { return 1; }
const one = (x) => x;
export const a = serverFn(none);
export const b = serverFn(one);
export const c = serverFn(impl);`,
      ),
    ).toEqual([
      { name: "a", takesArguments: false, hasSchema: false },
      { name: "b", takesArguments: true, hasSchema: false },
      { name: "c", takesArguments: true, hasSchema: false, unknown: "is imported from ./impl" },
    ]);
  });

  it("a response option: rpc(schema, fn, opts) has a schema, rpc(fn, opts) is read by fn", () => {
    expect(
      rpcInputs(
        "s.server.ts",
        `${RPC}import { impl } from "./impl";
export const a = rpc(z.tuple([z.string()]), async (id) => id, { response: User });
export const b = rpc(type(["string"]), (id) => id, { response: User });
export const c = rpc(async () => row, { response: User });
export const d = rpc(async (x) => x, { response: User });
export const e = rpc(impl, { response: User });`,
      ),
    ).toEqual([
      { name: "a", takesArguments: true, hasSchema: true },
      { name: "b", takesArguments: true, hasSchema: true },
      { name: "c", takesArguments: false, hasSchema: false },
      { name: "d", takesArguments: true, hasSchema: false },
      { name: "e", takesArguments: true, hasSchema: false, unknown: "is imported from ./impl" },
    ]);
  });

  it("a pair it cannot tell apart takes arguments without a schema", () => {
    const ambiguous = {
      takesArguments: true,
      hasSchema: false,
      unknown: "cannot tell rpc(schema, fn) from rpc(fn, options) here",
    };
    expect(
      rpcInputs(
        "s.server.ts",
        `${RPC}import { handler, opts, Args } from "./x";
import * as ns from "./ns";
const Local = z.tuple([z.string()]);
export const a = rpc(handler, opts);
export const b = rpc(handler, opts, undefined);
export const c = rpc(ns.handler, ns.opts);
export const d = rpc(Args, handler);
export const e = rpc(z.tuple([z.string()]), handler);
export const f = rpc(Local, handler, opts);
export const g = rpc(async () => 1, opts);
export const h = rpc(handler, undefined);
export const i = rpc(handler, null);`,
      ),
    ).toEqual([
      { name: "a", ...ambiguous },
      { name: "b", ...ambiguous },
      { name: "c", ...ambiguous },
      { name: "d", ...ambiguous },
      { name: "e", takesArguments: true, hasSchema: true },
      { name: "f", takesArguments: true, hasSchema: true },
      { name: "g", takesArguments: false, hasSchema: false },
      { name: "h", takesArguments: true, hasSchema: false, unknown: "is imported from ./x" },
      { name: "i", takesArguments: true, hasSchema: false, unknown: "is imported from ./x" },
    ]);
  });

  it("finds nothing in a module that does not import Fast's rpc", () => {
    expect(rpcInputs("s.server.ts", `export const a = rpc(async (x) => x);`)).toEqual([]);
  });
});
