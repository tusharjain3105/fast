import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";

import { h } from "../../src/dom/h";
import { _setSSR } from "../../src/reactivity/env";
import { _setConstantState } from "../../src/reactivity/server-writes";
import {
  _callerLocation,
  _resetSharedStateWarnings,
  _setSharedStateWarning,
  _sharedStateChecks,
} from "../../src/reactivity/shared-state";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-116: in fast dev, a write during a server render to a state() or store()
// created outside any render warns once, naming both lines.

const SOURCE = readFileSync(import.meta.path, "utf8").split("\n");

/** The 1-based line holding `marker`, so the expected locations follow edits to this file. */
function lineOf(marker: string): number {
  const index = SOURCE.findIndex((line) => line.includes(`// ${marker}`));
  if (index === -1) throw new Error(`no marker ${marker}`);
  return index + 1;
}

const DOCS = "docs/reactivity/server-and-shared-state.mdx";

let warn: ReturnType<typeof spyOn>;

function warnings(): string[] {
  return warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
}

function render(component: () => Node): Promise<string> {
  return runWithServerUrl(new Request("http://localhost/login"), "/login", () =>
    renderToString(component),
  );
}

// PRD-117 made server state constant; this warning now belongs to the
// `server: { constantState: false }` off switch, so every test here runs under it.
beforeEach(() => {
  _setConstantState(false);
  _setSharedStateWarning(true);
  _resetSharedStateWarnings();
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  _setSharedStateWarning(false);
  _setConstantState(true);
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 1: module-level state written during a server render
// ---------------------------------------------------------------------------

describe("state() - shared state written during a server render", () => {
  it("SSR mode - warns once, naming where it was made and written, and still renders", async () => {
    const authMode = state("signup"); // CREATE-STATE
    function Login(): Node {
      authMode.value = "login"; // WRITE-STATE
      return h("p", null, authMode.value);
    }

    const first = await render(Login);
    const second = await render(Login);

    expect(first).toContain("<p>login</p>");
    expect(second).toContain("<p>login</p>");
    const logged = warnings();
    expect(logged).toHaveLength(1);
    const file = "shared-state-warning.test.ts";
    expect(logged[0]).toContain(`state() created at`);
    expect(logged[0]).toContain(`${file}:${lineOf("CREATE-STATE")}:`);
    expect(logged[0]).toContain(`written at`);
    expect(logged[0]).toContain(`${file}:${lineOf("WRITE-STATE")}:`);
    expect(logged[0]).toContain(DOCS);
    expect(logged[0]).toContain("warnSharedState: false");
  });

  it("SSR mode - warns for a write that leaves the value unchanged", async () => {
    const mode = state("login");
    await render(() => {
      mode.value = "login";
      return h("p", null, "x");
    });
    expect(warnings()).toHaveLength(1);
  });

  it("SSR mode - warns once per state, not once in all", async () => {
    const a = state(0);
    const b = state(0);
    await render(() => {
      a.value = 1;
      b.value = 1;
      return h("p", null, "x");
    });
    expect(warnings()).toHaveLength(2);
  });
});

describe("store() - shared store written during a server render", () => {
  it("SSR mode - warns once for a member write, naming both lines", async () => {
    const cart = store({ items: [] as string[], owner: { name: "" } }); // CREATE-STORE
    function Page(): Node {
      cart.owner.name = "ada"; // WRITE-STORE
      cart.items.push("hat");
      return h("p", null, cart.owner.name);
    }

    expect(await render(Page)).toContain("<p>ada</p>");
    const logged = warnings();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("store() created at");
    expect(logged[0]).toContain(`shared-state-warning.test.ts:${lineOf("CREATE-STORE")}:`);
    expect(logged[0]).toContain(`shared-state-warning.test.ts:${lineOf("WRITE-STORE")}:`);
  });
});

// ---------------------------------------------------------------------------
// Task 1: what does not warn
// ---------------------------------------------------------------------------

describe("shared state - writes that do not warn", () => {
  it("SSR mode - a state or store created inside the component is the render's own", async () => {
    await render(() => {
      const open = state(false);
      const form = store({ email: "" });
      open.value = true;
      form.email = "a@b.c";
      return h("p", null, "x");
    });
    expect(warnings()).toHaveLength(0);
  });

  it("SSR mode - a server write outside any render, as a module initialiser makes", () => {
    const counter = state(0);
    const settings = store({ theme: "light" });
    counter.value = 1;
    settings.theme = "dark";
    expect(warnings()).toHaveLength(0);
  });

  it("writes in the browser do not warn", () => {
    _setSSR(false);
    const theme = state("light");
    const prefs = store({ open: false });
    theme.value = "dark";
    prefs.open = true;
    expect(warnings()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: off switch and the production write path
// ---------------------------------------------------------------------------

describe("shared state - off switch and production", () => {
  it("SSR mode - off, a write during a render neither warns nor runs a check", async () => {
    _setSharedStateWarning(false);
    const mode = state("signup");
    const cart = store({ n: 0 });
    _setSharedStateWarning(true);
    const before = _sharedStateChecks();
    await render(() => {
      mode.value = "login";
      cart.n = 1;
      return h("p", null, "x");
    });
    expect(warnings()).toHaveLength(0);
    expect(_sharedStateChecks()).toBe(before);
  });

  it("SSR mode - on, the same write runs the check", async () => {
    const mode = state("signup");
    const before = _sharedStateChecks();
    await render(() => {
      mode.value = "login";
      return h("p", null, "x");
    });
    expect(_sharedStateChecks()).toBe(before + 1);
  });
});

// ---------------------------------------------------------------------------
// Task 1: which frame the warning names
// ---------------------------------------------------------------------------

describe("_callerLocation() - the frame a warning names", () => {
  const stack = [
    "Error",
    "    at guard (/repo/packages/core/src/reactivity/shared-state.ts:90:5)",
    "    at set (/app/node_modules/@fast/core/src/reactivity/state.ts:12:3)",
    "    at setMode (/app/node_modules/auth-kit/index.js:7:9)",
    "    at Login (/app/routes/login.tsx:4:3)",
  ].join("\n");

  it("skips Fast's own frames", () => {
    expect(_callerLocation(stack)).toBe("/app/node_modules/auth-kit/index.js:7:9");
  });

  it("prefers the app's first frame over a library's for the write", () => {
    expect(_callerLocation(stack, true)).toBe("/app/routes/login.tsx:4:3");
  });

  it("names the library frame when no app frame is on the stack", () => {
    const libraryOnly = stack.split("\n").slice(0, 4).join("\n");
    expect(_callerLocation(libraryOnly, true)).toBe("/app/node_modules/auth-kit/index.js:7:9");
  });
});

// ---------------------------------------------------------------------------
// PRD-119: route-group folders stay in the printed path
// ---------------------------------------------------------------------------

describe("_callerLocation() - paths with route-group folders", () => {
  function frame(line: string): string {
    return ["Error", line].join("\n");
  }

  it("keeps a (group) folder in a named frame", () => {
    expect(_callerLocation(frame("    at fn (/x/routes/(auth)/_layout.tsx:5:23)"))).toBe(
      "/x/routes/(auth)/_layout.tsx:5:23",
    );
  });

  it("keeps a (group) folder in an anonymous frame", () => {
    expect(_callerLocation(frame("    at /x/routes/(auth)/_layout.tsx:5:23"))).toBe(
      "/x/routes/(auth)/_layout.tsx:5:23",
    );
  });

  it("keeps nested groups", () => {
    expect(_callerLocation(frame("    at Layout (/x/routes/(a)/(b)/_layout.tsx:1:2)"))).toBe(
      "/x/routes/(a)/(b)/_layout.tsx:1:2",
    );
  });

  it("strips file:// and a query string around a (group) folder", () => {
    expect(
      _callerLocation(frame("    at Layout (file:///x/routes/(auth)/_layout.tsx?t=123:5:23)")),
    ).toBe("/x/routes/(auth)/_layout.tsx:5:23");
    expect(_callerLocation(frame("    at file:///x/routes/(auth)/login.tsx?t=9:3:4"))).toBe(
      "/x/routes/(auth)/login.tsx:3:4",
    );
  });

  it("parses frames without groups as before", () => {
    expect(_callerLocation(frame("    at /x/routes/login.tsx:4:3"))).toBe(
      "/x/routes/login.tsx:4:3",
    );
    expect(_callerLocation(frame("    at async Login (/x/routes/login.tsx:4:3)"))).toBe(
      "/x/routes/login.tsx:4:3",
    );
    expect(_callerLocation(frame("    at file:///x/routes/login.tsx?t=1:4:3"))).toBe(
      "/x/routes/login.tsx:4:3",
    );
    expect(_callerLocation(frame("    at <anonymous>"))).toBeNull();
    expect(_callerLocation(frame("    at native"))).toBeNull();
  });

  it("skips a Fast frame and names the app frame inside a group", () => {
    const stack = [
      "Error",
      "    at set (/repo/packages/core/src/reactivity/state.ts:12:3)",
      "    at Layout (/x/routes/(auth)/_layout.tsx:5:23)",
    ].join("\n");
    expect(_callerLocation(stack, true)).toBe("/x/routes/(auth)/_layout.tsx:5:23");
  });

  it("eval frame — skipped, so the next real frame is named", () => {
    const evalFrame = "    at eval (eval at <anonymous> (/p/a.ts:1:2), <anonymous>:1:1)";
    expect(_callerLocation(frame(evalFrame))).toBeNull();
    const stack = ["Error", evalFrame, "    at Layout (/x/routes/(auth)/_layout.tsx:5:23)"].join(
      "\n",
    );
    expect(_callerLocation(stack)).toBe("/x/routes/(auth)/_layout.tsx:5:23");
  });

  it("keeps spaces in a path, in named and anonymous frames", () => {
    const path = "/Users/x/My Projects/routes/(auth)/_layout.tsx";
    expect(_callerLocation(frame(`    at Layout (${path}:5:23)`))).toBe(`${path}:5:23`);
    expect(_callerLocation(frame(`    at ${path}:5:23`))).toBe(`${path}:5:23`);
  });

  it("parses a fn@path frame with a group folder", () => {
    expect(_callerLocation(frame("fn@/p/routes/(a)/x.ts:1:2"))).toBe("/p/routes/(a)/x.ts:1:2");
  });
});
