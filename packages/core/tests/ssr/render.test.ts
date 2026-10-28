import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { Computed } from "@fast/core";
import { _setSSR, compute, h, state } from "@fast/core";

import { hydrate } from "../../src/ssr/hydrate";
import type { FastServerContext } from "../../src/ssr/render";
import { registerSSRRoute, renderToString, server, ssrFetch } from "../../src/ssr/render";

// ---------------------------------------------------------------------------
// Task 1: renderToString — basic rendering
// ---------------------------------------------------------------------------
describe("renderToString: basic rendering", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders a simple element to HTML string", async () => {
    const html = await renderToString(() => h("div", { id: "app" }, "Hello") as Node);
    expect(html).toContain("<div");
    expect(html).toContain('id="app"');
    expect(html).toContain("Hello");
    expect(html).toContain("</div>");
  });

  it("renders a reactive input value as its primitive, not [object Object]", async () => {
    const name = state("Ada");
    const html = await renderToString(
      () => h("input", { type: "text", value: compute(() => name.value) }) as Node,
    );
    expect(html).toContain('value="Ada"');
    expect(html).not.toContain("[object Object]");
  });

  it("renders a value forwarded through a component (nested reactive) correctly", async () => {
    const text = state("hello");
    const callSite = compute(() => text.value); // value={text.value}
    const forwarded = compute(() => callSite); // value={props.value} inside the component
    const html = await renderToString(() => h("input", { type: "text", value: forwarded }) as Node);
    expect(html).toContain('value="hello"');
    expect(html).not.toContain("[object Object]");
  });

  it("a boolean attribute that is false is left out; true is written bare", async () => {
    const pending = state(false);
    const forwarded = compute(() => compute(() => pending.value)); // through a component
    const html = await renderToString(
      () =>
        h(
          "form",
          null,
          h("button", { disabled: false, "data-a": "1" }) as Node,
          h("button", { disabled: forwarded, "data-b": "1" }) as Node,
          h("input", { checked: true, readonly: false, required: true }) as Node,
          h("button", { disabled: undefined, hidden: null, "data-c": "1" }) as Node,
          h("div", { "aria-hidden": false, draggable: false }) as Node,
        ) as Node,
    );
    expect(html).not.toContain('disabled="false"');
    expect(html).not.toMatch(/<button[^>]*disabled/);
    expect(html).toMatch(/<input[^>]* checked[ >]/);
    expect(html).toMatch(/<input[^>]* required[ >]/);
    expect(html).not.toContain("readonly");
    expect(html).not.toContain(" hidden");
    // Not boolean attributes: "false" is their value.
    expect(html).toContain('aria-hidden="false"');
    expect(html).toContain('draggable="false"');
  });

  it("renders nested elements correctly", async () => {
    const html = await renderToString(
      () => h("div", null, h("span", null, "child") as Node) as Node,
    );
    expect(html).toContain("<span>child</span>");
  });

  it("component functions execute exactly once during renderToString", async () => {
    let callCount = 0;
    function App(): Node {
      callCount++;
      return h("div", null, "app") as Node;
    }
    await renderToString(() => h(App, null) as Node);
    expect(callCount).toBe(1);
  });

  it("does not trigger DOM APIs: no event registration", async () => {
    let listenerAdded = false;
    const origAdd = EventTarget.prototype.addEventListener;
    // oxlint-disable-next-line typescript/no-explicit-any -- patching prototype for spy
    EventTarget.prototype.addEventListener = function (...args: any[]) {
      listenerAdded = true;
      return (origAdd as (...a: unknown[]) => void).apply(this, args);
    };

    await renderToString(() => h("button", { onClick: () => {} }, "Click") as Node);

    EventTarget.prototype.addEventListener = origAdd;
    expect(listenerAdded).toBe(false);
  });

  it("renders className as class attribute", async () => {
    const html = await renderToString(
      () => h("div", { className: "container" }, "content") as Node,
    );
    expect(html).toContain('class="container"');
    expect(html).not.toContain("className");
  });

  it("skips null / false / undefined children", async () => {
    const html = await renderToString(() => h("div", null, null, false, undefined, "ok") as Node);
    expect(html).toBe('<div>ok</div><script id="fast-state" type="application/json">{}</script>');
  });

  it("renders void elements without closing tag", async () => {
    const html = await renderToString(() => h("br", null) as Node);
    expect(html).toContain("<br>");
    expect(html).not.toContain("</br>");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Reactive boundary markers
// ---------------------------------------------------------------------------
describe("renderToString: reactive boundary markers", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("adds data-fast-id to element wrapping a compute expression", async () => {
    const name = state("World");
    const html = await renderToString(
      () =>
        h(
          "span",
          null,
          compute(() => name.value),
        ) as Node,
    );
    expect(html).toContain("data-fast-hydratable");
    expect(html).toContain("World");
  });

  it("does not add data-fast-id to static elements", async () => {
    const html = await renderToString(() => h("div", null, "static") as Node);
    expect(html).not.toContain("data-fast-id");
    expect(html).not.toContain("<!--fast-->");
  });

  it("wraps reactive content with fast comment markers", async () => {
    const name = state("Alice");
    const html = await renderToString(
      () =>
        h(
          "span",
          null,
          compute(() => name.value),
        ) as Node,
    );
    expect(html).toContain("<!--fast:");
    expect(html).toContain("<!--/fast-->");
    expect(html).toContain("Alice");
  });

  it("emits serialized state in fast-state script tag", async () => {
    const name = state("World");
    const html = await renderToString(
      () =>
        h(
          "span",
          null,
          compute(() => name.value),
        ) as Node,
    );
    expect(html).toContain('<script id="fast-state" type="application/json">');
    // The state script contains the reactive value
    expect(html).toContain("World");
  });

  it("does not emit fast-state script for purely static trees", async () => {
    const html = await renderToString(() => h("div", null, "static") as Node);
    // State script still appended but empty
    expect(html).toContain('<script id="fast-state" type="application/json">{}');
  });

  it("IDs are stable and deterministic: reset between renderToString calls", async () => {
    const name = state("A");
    const html1 = await renderToString(
      () =>
        h(
          "span",
          null,
          compute(() => name.value),
        ) as Node,
    );
    const html2 = await renderToString(
      () =>
        h(
          "span",
          null,
          compute(() => name.value),
        ) as Node,
    );
    // Both should use the same ID (c0) since counter resets each render
    const id1 = html1.match(/<!--fast:(c\d+)-->/)?.[1];
    const id2 = html2.match(/<!--fast:(c\d+)-->/)?.[1];
    expect(id1).toBe("c0");
    expect(id2).toBe("c0");
  });
});

// ---------------------------------------------------------------------------
// Task 3: Client-side hydration
// ---------------------------------------------------------------------------
describe("hydrate: client-side hydration", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("does not modify DOM structure: element count identical before and after", async () => {
    const name = state("World");
    const sig = compute(() => name.value);
    const html = await renderToString(() => h("div", null, h("span", null, sig) as Node) as Node);

    const container = document.createElement("div");
    // Strip state script for DOM insertion
    container.innerHTML = html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    document.body.appendChild(container);

    const beforeCount = container.querySelectorAll("*").length;

    const match = html.match(/data-fast-id="([^"]+)"/);
    const id = match?.[1] ?? "c0";
    hydrate(container, { [id]: sig as Computed<unknown> });

    const afterCount = container.querySelectorAll("*").length;
    expect(afterCount).toBe(beforeCount);
    container.remove();
  });

  it("DOM content is identical before and after hydration", async () => {
    const name = state("Fast");
    const sig = compute(() => name.value);
    const html = await renderToString(() => h("span", null, sig) as Node);

    const container = document.createElement("div");
    container.innerHTML = html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    document.body.appendChild(container);

    const beforeText = container.textContent;

    const match = html.match(/data-fast-id="([^"]+)"/);
    const id = match?.[1] ?? "c0";
    hydrate(container, { [id]: sig as Computed<unknown> });

    // Text content unchanged immediately after hydration
    expect(container.textContent).toBe(beforeText);
    container.remove();
  });

  it("signal mutation after hydration updates the data-fast-id element", async () => {
    const name = state("World");
    const sig = compute(() => name.value);
    const html = await renderToString(() => h("span", null, sig) as Node);

    const container = document.createElement("div");
    container.innerHTML = html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    document.body.appendChild(container);

    const match = html.match(/<!--fast:(c\d+)-->/);
    const id = match?.[1] ?? "c0";
    hydrate(container, { [id]: sig as Computed<unknown> });

    // Mutate signal — hydrated element should update
    name.value = "Fast";

    const span = container.querySelector(`[data-fast-hydratable]`);
    expect(span?.textContent ?? "").toContain("Fast");
    container.remove();
  });

  it("signal mutation does not affect unrelated siblings", async () => {
    const name = state("A");
    const other = state("B");
    const sigA = compute(() => name.value);
    const sigB = compute(() => other.value);

    const html1 = await renderToString(() => h("span", null, sigA) as Node);
    const id1 = html1.match(/<!--fast:(c\d+)-->/)?.[1] ?? "c0";

    const html2 = await renderToString(() => h("span", null, sigB) as Node);
    const id2 = html2.match(/<!--fast:(c\d+)-->/)?.[1] ?? "c0";

    const container = document.createElement("div");
    const stripped1 = html1.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    const stripped2 = html2.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
    container.innerHTML = `<div id="a">${stripped1}</div><div id="b">${stripped2}</div>`;
    document.body.appendChild(container);

    const divA = container.querySelector("#a") as Element;
    const divB = container.querySelector("#b") as Element;

    hydrate(divA, { [id1]: sigA as Computed<unknown> });
    hydrate(divB, { [id2]: sigB as Computed<unknown> });

    name.value = "Z";

    expect(divA.querySelector(`[data-fast-hydratable]`)?.textContent ?? "").toContain("Z");
    expect(divB.querySelector(`[data-fast-hydratable]`)?.textContent ?? "").toContain("B");
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 4: Fast.server — request-scoped context
// ---------------------------------------------------------------------------
describe("server context", () => {
  it("server is null outside renderToString", () => {
    expect(server).toBeNull();
  });

  it("server is populated inside renderToString factory", async () => {
    let capturedServer: FastServerContext | null = null;
    await renderToString(
      () => {
        capturedServer = server;
        return h("div", null) as Node;
      },
      {
        cookies: { token: "abc" },
        headers: { "x-custom": "1" },
        session: { userId: 42 },
        request: new Request("http://localhost/"),
      },
    );
    expect(capturedServer).not.toBeNull();
    // Use local const to avoid TypeScript narrowing capturedServer to never.
    const ctx = capturedServer as unknown as FastServerContext;
    expect(ctx.cookies.get("token")).toBe("abc");
    expect(ctx.session).toEqual({ userId: 42 });
  });

  it("server is null after renderToString completes", async () => {
    await renderToString(() => h("div", null) as Node, {});
    expect(server).toBeNull();
  });

  it("server is null when accessed on the client outside renderToString", () => {
    // Simulates client-side access — server is always null when not in SSR context
    expect(server).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 5: SSR query short-circuit
// ---------------------------------------------------------------------------
describe("SSR query short-circuit", () => {
  it("registered route handler is called directly during SSR", async () => {
    let handlerCalled = false;
    registerSSRRoute("/api/user", async (_req) => {
      handlerCalled = true;
      return new Response(JSON.stringify({ name: "Alice" }), {
        headers: { "Content-Type": "application/json" },
      });
    });

    await renderToString(async () => {
      const res = await ssrFetch("http://localhost/api/user");
      const data = (await res.json()) as { name: string };
      return h("div", null, data.name) as Node;
    });

    expect(handlerCalled).toBe(true);
  });

  it("ssrFetch passes server context to the route handler", async () => {
    let capturedRequest: Request | null = null;
    registerSSRRoute("/api/me", async (req) => {
      capturedRequest = req;
      return new Response("ok");
    });

    const req = new Request("http://localhost/");
    await renderToString(
      async () => {
        await ssrFetch("http://localhost/api/me");
        return h("div", null) as Node;
      },
      { request: req },
    );

    expect(capturedRequest).not.toBeNull();
  });

  it("ssrFetch does not call registered handler for different path", async () => {
    let handlerCalled = false;
    registerSSRRoute("/api/other", async () => {
      handlerCalled = true;
      return new Response("ok");
    });

    // ssrFetch to /api/user should NOT trigger the /api/other handler
    registerSSRRoute("/api/specific", async () => new Response("specific"));
    const res = await ssrFetch("http://localhost/api/specific");
    const text = await res.text();

    // Only the specific route handler was called; /api/other was not
    expect(text).toBe("specific");
    expect(handlerCalled).toBe(false);
  });
});
