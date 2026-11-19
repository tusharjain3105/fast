import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Form } from "../../src/dom/form";
import { h } from "../../src/dom/h";
import { _setSSR } from "../../src/reactivity/env";
import { form } from "../../src/reactivity/form";
import { FORM_ACTION_FIELD } from "../../src/reactivity/form-post";
import { _nameRpc } from "../../src/rpc/id";
import { CSRF_FIELD } from "../../src/server/csrf";
import "../../src/server/form-post";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

function stamped<V>(
  fn: (values: V) => Promise<unknown>,
  id: string,
): (values: V) => Promise<unknown> {
  _nameRpc(fn, id);
  return fn;
}

function signupForm(): ReturnType<typeof makeSignup> {
  return makeSignup();
}

function makeSignup() {
  return form({
    fields: {
      handle: {
        value: "",
        validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
      },
      agree: { value: false },
      address: { city: { value: "Paris" } },
      tags: { type: "array", initial: [{ label: "x" }], fields: { label: { value: "" } } },
    },
    action: stamped(async () => {}, "act-1"),
  });
}

type Signup = ReturnType<typeof makeSignup>;

function page(f: Signup): Node {
  const address = f.address as { city: unknown };
  const tags = f.tags as { [index: number]: { label: unknown } };
  return h(
    Form as never,
    { of: f } as never,
    h("input", { "bind:value": f.handle }),
    h("input", { type: "checkbox", "bind:checked": f.agree }),
    h("input", { "bind:value": address.city }),
    h("input", { "bind:value": tags[0].label }),
    h("input", { name: "custom", "bind:value": f.handle }),
  );
}

// ---------------------------------------------------------------------------
// Task 1: <Form of> renders a real form, bind: renders name
// ---------------------------------------------------------------------------
describe("Form(): server markup", () => {
  it("renders method, action, the action id and the CSRF token", async () => {
    const f = signupForm();
    const html = await runWithServerUrl(
      new Request("http://localhost/signup?ref=home"),
      "/signup",
      () => renderToString(() => page(f)),
    );
    expect(html).toContain('<form method="post" action="/signup?ref=home"');
    expect(html).toContain(`<input type="hidden" name="${FORM_ACTION_FIELD}" value="act-1"`);
    expect(html).toMatch(new RegExp(`name="${CSRF_FIELD}" value="[A-Za-z0-9_-]{43}"`));
  });

  it("bind: on a form field renders its name: leaf, checkbox, nested, array", async () => {
    const html = await renderToString(() => page(signupForm()));
    expect(html).toMatch(/<input value="" name="handle"/);
    expect(html).toMatch(/<input type="checkbox" name="agree"/);
    expect(html).toMatch(/<input value="Paris" name="address\.city"/);
    expect(html).toMatch(/<input value="x" name="tags\.0\.label"/);
  });

  it("an explicit name is kept", async () => {
    const html = await renderToString(() => page(signupForm()));
    expect(html).toContain('name="custom"');
    expect(html.match(/name="handle"/g)?.length).toBe(1);
  });

  it("outside a request no token is issued", async () => {
    const html = await renderToString(() => page(signupForm()));
    expect(html).toContain(`name="${CSRF_FIELD}" value=""`);
  });

  it("a form without an action renders a plain form and unnamed fields", async () => {
    const f = form({ fields: { handle: { value: "" } } });
    const html = await renderToString(() =>
      h(Form as never, { of: f } as never, h("input", { "bind:value": f.handle })),
    );
    expect(html).toMatch(/^<form data-fast-ev="e\d+"><input value=""/);
    expect(html).not.toContain("name=");
    expect(html).not.toContain("method=");
  });

  it("an action that is not a server function is refused, naming the fix", async () => {
    const f = form({ fields: { a: { value: "" } }, action: async () => {} });
    await expect(renderToString(() => h(Form as never, { of: f } as never))).rejects.toThrow(
      /rpc\(\) export of a \.server\.ts module/,
    );
  });

  it("of must be a form()", async () => {
    await expect(renderToString(() => h(Form as never, { of: {} } as never))).rejects.toThrow(
      /result of form\(\)/,
    );
  });
});

describe("Form(): in the browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders the same form and names fields on the client", () => {
    const el = page(signupForm()) as HTMLFormElement;
    expect(el.getAttribute("method")).toBe("post");
    expect(el.getAttribute("action")).toBe(location.pathname + location.search);
    const names = Array.from(el.querySelectorAll("input")).map((input) => input.name);
    expect(names).toEqual([
      FORM_ACTION_FIELD,
      CSRF_FIELD,
      "handle",
      "agree",
      "address.city",
      "tags.0.label",
      "custom",
    ]);
  });

  it("intercepts submit: no page load, submit() runs the action", async () => {
    const calls: unknown[] = [];
    const f = form({
      fields: { handle: { value: "ada" } },
      action: stamped(async (values) => {
        calls.push(values);
      }, "act-2"),
      redirect: "/done",
    });
    const el = h(Form as never, { of: f } as never) as HTMLFormElement;
    document.body.appendChild(el);
    const event = new Event("submit", { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    await Bun.sleep(0);
    expect(event.defaultPrevented).toBe(true);
    expect(calls).toEqual([{ handle: "ada" }]);
    el.remove();
  });

  it("a user onSubmit runs first; preventDefault() in it skips Fast's submit", async () => {
    const calls: unknown[] = [];
    const seen: string[] = [];
    const f = form({
      fields: { handle: { value: "ada" } },
      action: stamped(async (values) => {
        calls.push(values);
      }, "act-4"),
      redirect: "/done",
    });
    let block = false;
    const el = h(
      Form as never,
      {
        of: f,
        onSubmit: (event: Event) => {
          seen.push("user");
          if (block) event.preventDefault();
        },
      } as never,
    ) as HTMLFormElement;
    document.body.appendChild(el);
    const send = async (): Promise<Event> => {
      const event = new Event("submit", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      await Bun.sleep(0);
      return event;
    };
    expect((await send()).defaultPrevented).toBe(true);
    expect(seen).toEqual(["user"]);
    expect(calls).toEqual([{ handle: "ada" }]);
    block = true;
    await send();
    expect(seen).toEqual(["user", "user"]);
    expect(calls).toHaveLength(1);
    el.remove();
  });

  it("the clicked submit button's name and value reach the field, as a native post", async () => {
    const calls: unknown[] = [];
    const f = form({
      fields: { title: { value: "x" }, status: { value: "draft" } },
      action: stamped(async (values) => {
        calls.push(values);
      }, "act-3"),
      redirect: "/done",
    });
    const publish = h("button", { name: "status", value: "published" }) as HTMLButtonElement;
    const el = h(Form as never, { of: f } as never, publish) as HTMLFormElement;
    document.body.appendChild(el);
    const event = new Event("submit", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "submitter", { value: publish });
    el.dispatchEvent(event);
    await Bun.sleep(0);
    expect(calls).toEqual([{ title: "x", status: "published" }]);
    el.remove();
  });
});
