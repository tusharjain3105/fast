import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, Show } from "@fast/core";

import { _setSSR, isSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// What the browser does when the server rendered a different value than the
// browser computes, as a module-level state() written during a server render
// produces (docs/reactivity/server-and-shared-state.mdx, the auth example).

async function ssrThenHydrate(factory: () => Node): Promise<void> {
  _setSSR(true);
  const html = await renderToString(factory);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(factory as never);
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// The server thinks "login", the browser thinks "signup".
function Layout(): Node {
  const mode = compute(() => (isSSR ? "login" : "signup"));
  return h(
    "div",
    null,
    h(
      "h1",
      { "data-testid": "heading" },
      compute(() => (mode.value === "login" ? "Log in" : "Sign up")),
    ),
    Show({
      when: compute(() => mode.value === "login"),
      children: () => h("p", { "data-testid": "login-only" }, "Forgot password?") as Node,
    }) as Node,
  ) as Node;
}

describe("hydrate() — server and browser disagree", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a text binding shows the server's value, then the browser's after hydration", async () => {
    _setSSR(true);
    const html = await renderToString(Layout);
    expect(html).toContain("Log in");
    await ssrThenHydrate(Layout);
    await flush();
    expect(document.querySelector('[data-testid="heading"]')?.textContent).toBe("Sign up");
  });

  // FRAMEWORK BUG: <Show> adopts the server's branch at hydration without
  // checking its condition, so a branch the browser would not show stays on
  // screen until the condition next changes. Text bindings correct themselves;
  // control flow does not. Seen in the e2e fixture at /server-auth/signup after
  // /server-auth/login. Unskip once hydration reconciles a mismatched branch.
  it.skip("a <Show> branch the browser would not render is removed after hydration", async () => {
    await ssrThenHydrate(Layout);
    await flush();
    expect(document.querySelector('[data-testid="login-only"]')).toBeNull();
  });
});
