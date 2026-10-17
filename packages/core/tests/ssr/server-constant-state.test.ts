import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import {
  _resetServerWriteWarnings,
  _serverWritable,
  _setConstantState,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { decode, encode } from "../../src/rpc/codec";
import { withRequestContext } from "../../src/rpc/context";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { defineSocket, type ServerSocket } from "../../src/socket/define";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-117: on the server, state() and store() hold their initial value and
// ignore writes; reactivity is the browser's job.

const SOURCE = readFileSync(import.meta.path, "utf8").split("\n");

/** The 1-based line holding `marker`, so the expected locations follow edits to this file. */
function lineOf(marker: string): number {
  const index = SOURCE.findIndex((line) => line.includes(`// ${marker}`));
  if (index === -1) throw new Error(`no marker ${marker}`);
  return index + 1;
}

const FILE = "server-constant-state.test.ts";

function inRequest<T>(path: string, fn: () => Promise<T>): Promise<T> {
  return runWithServerUrl(new Request(`http://localhost${path}`), path, fn);
}

function render(component: () => Node, path = "/"): Promise<string> {
  return inRequest(path, () => renderToString(component));
}

let warn: ReturnType<typeof spyOn>;

function warnings(): string[] {
  return warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
}

beforeEach(() => {
  _setSSR(true);
  _resetServerWriteWarnings();
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  _setServerWriteWarning(false);
  _setConstantState(true);
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 1: writes are ignored in every server scope
// ---------------------------------------------------------------------------

describe("state() and store() on the server - writes are ignored", () => {
  it("SSR mode - a write at module init leaves the initial value", () => {
    const counter = state(0);
    const settings = store({ theme: "light" });
    counter.value = 1;
    settings.theme = "dark";
    expect(counter.value).toBe(0);
    expect(counter.peek()).toBe(0);
    expect(settings.theme).toBe("light");
  });

  it("SSR mode - a module-level store written in a render is the initial value for that render and the next", async () => {
    const authStore = store({ mode: "unset" });
    const Page = (mode: string) => (): Node => {
      authStore.mode = mode;
      return h("p", null, authStore.mode) as Node;
    };
    expect(await render(Page("login"), "/login")).toContain("<p>unset</p>");
    expect(await render(Page("signup"), "/signup")).toContain("<p>unset</p>");
  });

  it("SSR mode - state made inside the component ignores a write in the same render", async () => {
    const html = await render(() => {
      const open = state(false);
      const form = store({ email: "" });
      open.value = true;
      form.email = "a@b.c";
      return h("p", null, `${String(open.value)}:${form.email}`) as Node;
    });
    expect(html).toContain("<p>false:</p>");
  });

  it("SSR mode - a loader's write is not seen across an await by a concurrent request", async () => {
    const mode = state("unset");
    async function loader(value: string, delay: number): Promise<string> {
      mode.value = value;
      await Bun.sleep(delay);
      return mode.value;
    }
    const [slow, quick] = await Promise.all([
      inRequest("/login", () => loader("login", 20)),
      inRequest("/signup", () => loader("signup", 0)),
    ]);
    expect([slow, quick]).toEqual(["unset", "unset"]);
  });

  it("SSR mode - an API handler's write is not seen by the next caller", async () => {
    const hits = state(0);
    const handler = async (): Promise<number> => {
      const previous = hits.value;
      hits.value += 1;
      return previous;
    };
    await withRequestContext(new Request("http://localhost/api/a"), handler);
    expect(await withRequestContext(new Request("http://localhost/api/b"), handler)).toBe(0);
  });

  it("SSR mode - an rpc() function's write is ignored", async () => {
    const visits = store({ count: 0 });
    _clearRpcRegistry();
    registerRpcModule("routes/visits.server.ts", {
      bump: rpc(async () => {
        visits.count += 1;
        return visits.count;
      }),
    });
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: rpcId("routes/visits.server.ts", "bump"), args: [] }),
      }),
    );
    const payload = (await response.json()) as { ok: boolean; value: unknown };
    expect(payload.ok).toBe(true);
    expect(decode(payload.value as ReturnType<typeof encode>)).toBe(0);
    expect(visits.count).toBe(0);
    _clearRpcRegistry();
  });

  it("SSR mode - a socket handler's write is ignored", async () => {
    const presence = store({ online: [] as string[] });
    const socket = defineSocket<string, string>({
      message: (_ws, name) => {
        presence.online.push(name);
      },
    });
    await socket.message?.({} as ServerSocket<string, undefined>, "ann");
    expect(presence.online).toEqual([]);
    expect(presence.online.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: nested store members and arrays
// ---------------------------------------------------------------------------

describe("store() on the server - nested members and arrays", () => {
  it("SSR mode - a nested member write is ignored", () => {
    const user = store({ address: { city: "Paris" }, tags: ["a"] });
    user.address.city = "Rome";
    user.address = { city: "Oslo" };
    expect(user.address.city).toBe("Paris");
  });

  it("SSR mode - array mutators leave the array as it was", () => {
    const cart = store({ items: ["hat", "scarf", "boots"] });
    cart.items.push("gloves");
    cart.items.pop();
    cart.items.shift();
    cart.items.unshift("coat");
    cart.items.splice(1, 1);
    cart.items.sort();
    cart.items.reverse();
    cart.items[5] = "belt";
    cart.items.length = 0;
    expect([...cart.items]).toEqual(["hat", "scarf", "boots"]);
  });

  it("SSR mode - delete leaves the member in place", () => {
    const prefs = store<{ theme?: string }>({ theme: "dark" });
    delete prefs.theme;
    // Read through Reflect: TypeScript narrows the member to undefined after delete.
    expect(Reflect.get(prefs, "theme")).toBe("dark");
  });

  it("SSR mode - Object.defineProperty is ignored, top level and nested, and warns", () => {
    _setServerWriteWarning(true);
    const settings = store({ a: 1, nested: { b: 1 } });
    Object.defineProperty(settings, "a", { value: 2 });
    Object.defineProperty(settings, "added", { value: 3, configurable: true });
    Object.defineProperty(settings.nested, "b", { value: 2 });
    expect(settings.a).toBe(1);
    expect("added" in settings).toBe(false);
    expect(settings.nested.b).toBe(1);
    expect(warnings().some((w) => w.includes('"nested.b"'))).toBe(true);
  });

  it("SSR mode - a non-configurable defineProperty is refused, and the store is unchanged", () => {
    const settings = store({ a: 1 });
    expect(() => Object.defineProperty(settings, "a", { value: 2, configurable: false })).toThrow(
      TypeError,
    );
    expect(settings.a).toBe(1);
  });

  it("SSR mode - Object.setPrototypeOf is ignored, top level and nested", () => {
    const settings = store({ nested: { b: 1 } });
    const proto = { injected: true };
    Object.setPrototypeOf(settings, proto);
    Object.setPrototypeOf(settings.nested, proto);
    expect(Object.getPrototypeOf(settings)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(settings.nested)).toBe(Object.prototype);
  });

  it("SSR mode - a shallow store ignores writes too", () => {
    const flags = store({ on: false }, { shallow: true });
    flags.on = true;
    expect(flags.on).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the browser and framework-owned signals are unchanged
// ---------------------------------------------------------------------------

describe("state() and store() in the browser - writes still apply", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("writes and reads as always, with no warning", () => {
    _setServerWriteWarning(true);
    const theme = state("light");
    const cart = store({ items: [] as string[] });
    theme.value = "dark";
    cart.items.push("hat");
    delete (cart as { items?: string[] }).items;
    expect(theme.value).toBe("dark");
    expect("items" in cart).toBe(false);
    expect(warnings()).toHaveLength(0);
  });

  it("a signal made on the server is writable once the browser owns it", () => {
    _setSSR(true);
    const mode = state("a");
    _setSSR(false);
    mode.value = "b";
    expect(mode.value).toBe("b");
  });
});

describe("_serverWritable() - framework-owned signals", () => {
  it("SSR mode - a signal made inside it accepts server writes", () => {
    const pattern = _serverWritable(() => state(""));
    const href = _serverWritable(() => store({ href: "/" }));
    pattern.value = "/a/:id";
    href.href = "/a/1";
    expect(pattern.value).toBe("/a/:id");
    expect(href.href).toBe("/a/1");
  });

  it("SSR mode - one made after it returns is a constant again", () => {
    _serverWritable(() => state(0));
    const after = state(0);
    after.value = 1;
    expect(after.value).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the dev warning
// ---------------------------------------------------------------------------

describe("server writes - the dev warning", () => {
  beforeEach(() => _setServerWriteWarning(true));

  it("SSR mode - warns once per write site, naming the line, the fix and the docs", async () => {
    const mode = state("signup");
    function Login(): Node {
      mode.value = "login"; // WRITE-STATE
      return h("p", null, mode.value) as Node;
    }
    await render(Login, "/login");
    await render(Login, "/login");
    const logged = warnings();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("state() written on the server");
    expect(logged[0]).toContain("ignored");
    expect(logged[0]).toContain(`${FILE}:${lineOf("WRITE-STATE")}:`);
    expect(logged[0]).toContain("url");
    expect(logged[0]).toContain("loader data");
    expect(logged[0]).toContain("query()");
    expect(logged[0]).toContain("browser");
    expect(logged[0]).toContain("docs/reactivity/server-and-shared-state.mdx");
  });

  it("SSR mode - two write sites to one signal warn twice", () => {
    const mode = state("a");
    mode.value = "b";
    mode.value = "c";
    expect(warnings()).toHaveLength(2);
  });

  it("SSR mode - a store write names the member", () => {
    const cart = store({ owner: { name: "" } });
    cart.owner.name = "ada"; // WRITE-STORE
    const logged = warnings();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("store() written on the server");
    expect(logged[0]).toContain("owner.name");
    expect(logged[0]).toContain(`${FILE}:${lineOf("WRITE-STORE")}:`);
  });

  it("SSR mode - a write that keeps the value warns too", () => {
    const mode = state("login");
    mode.value = "login";
    expect(warnings()).toHaveLength(1);
  });

  it("SSR mode - silent when the warning is off, as in fast start", () => {
    _setServerWriteWarning(false);
    const mode = state("a");
    mode.value = "b";
    expect(warnings()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the off switch
// ---------------------------------------------------------------------------

describe("server: { constantState: false } - process-wide mutable server state", () => {
  beforeEach(() => _setConstantState(false));

  it("SSR mode - writes apply on the server and leak to the next render", async () => {
    const authStore = store({ mode: "unset" });
    const count = state(0);
    count.value = 2;
    const previous: string[] = [];
    const Page = (mode: string) => (): Node => {
      previous.push(authStore.mode);
      authStore.mode = mode;
      return h("p", null, authStore.mode) as Node;
    };
    expect(await render(Page("login"))).toContain("<p>login</p>");
    await render(Page("signup"));
    expect(previous).toEqual(["unset", "login"]);
    expect(count.value).toBe(2);
  });

  it("SSR mode - a write in a request makes a module compute read it in that request", async () => {
    const mode = state("a");
    const cart = store({ n: 0 });
    const both = compute(() => `${mode.value}:${cart.n}`);
    const seen = await inRequest("/", async () => {
      const before = both.value;
      mode.value = "b";
      const afterState = both.value;
      cart.n = 1;
      return [before, afterState, both.value];
    });
    expect(seen).toEqual(["a:0", "b:0", "b:1"]);
  });

  it("SSR mode - does not print the ignored-write warning", () => {
    _setServerWriteWarning(true);
    const mode = state("a");
    mode.value = "b";
    expect(warnings().filter((w) => w.includes("written on the server"))).toHaveLength(0);
  });
});
