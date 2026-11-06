// PRD-49: a form() posted with JavaScript off. Decoding by field type, the form's own
// validators on the server, the action id lookup, and what each outcome answers.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Form } from "../../src/dom/form";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { form, type FormInstance } from "../../src/reactivity/form";
import { _clearFormDefinitions, FORM_ACTION_FIELD } from "../../src/reactivity/form-post";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { serverStorage } from "../../src/server/context";
import {
  _formPostState,
  _isFormPost,
  answerFormPost,
  decodeFormValues,
  type FormPostOptions,
  issuesToFieldErrors,
  validateFormValues,
} from "../../src/server/form-post";
import { error } from "../../src/server/http-error";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";
import { validationError } from "../../src/validation/error";

function body(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

// ---------------------------------------------------------------------------
// Task 2: decoding by the type of each field's initial value
// ---------------------------------------------------------------------------
describe("decodeFormValues(): by field type", () => {
  const fields = {
    handle: { value: "" },
    age: { value: 0 },
    agree: { value: false },
    news: { value: true },
    colours: { value: [] as string[] },
    note: { value: "kept" },
    address: { city: { value: "" } },
    tags: { type: "array", initial: [], fields: { label: { value: "" }, weight: { value: 1 } } },
  };

  it("strings as posted, numbers as numbers, a checkbox present means true", () => {
    const { values } = decodeFormValues(
      fields,
      body([
        ["handle", "ada"],
        ["age", "36"],
        ["agree", "on"],
        ["colours", "red"],
        ["colours", "blue"],
        ["address.city", "Paris"],
      ]),
    );
    expect(values).toEqual({
      handle: "ada",
      age: 36,
      agree: true,
      news: false,
      colours: ["red", "blue"],
      note: "kept",
      address: { city: "Paris" },
      tags: [],
    });
  });

  it("a cleared or non-numeric number field is null, never 0 or NaN", () => {
    expect(decodeFormValues(fields, body([["age", ""]])).values.age).toBeNull();
    expect(decodeFormValues(fields, body([["age", "abc"]])).values.age).toBeNull();
  });

  it("array items by index, renumbered from zero, each field by its own type", () => {
    const decoded = decodeFormValues(
      fields,
      body([
        ["tags.2.label", "b"],
        ["tags.2.weight", "5"],
        ["tags.0.label", "a"],
        ["tags.x.label", "ignored"],
        ["tags.-1.label", "ignored"],
      ]),
    );
    expect(decoded.values.tags).toEqual([
      { label: "a", weight: null },
      { label: "b", weight: 5 },
    ]);
    expect(decoded.byName.get("tags.1.label")).toBe("b");
    expect(decoded.byName.has("tags.2.label")).toBe(false);
  });

  it("reads only the names the fields declare", () => {
    const { values } = decodeFormValues(
      fields,
      body([
        ["__proto__", "x"],
        ["isAdmin", "true"],
      ]),
    );
    expect(Object.keys(values)).not.toContain("isAdmin");
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
  });
});

describe("validateFormValues(): the client's validators, on the server", () => {
  const fields = {
    handle: {
      value: "",
      validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
    },
    address: { city: { value: "", validate: (v: string) => (v ? null : "Required") } },
    tags: {
      type: "array",
      fields: { label: { value: "", validate: (v: string) => (v ? null : "Empty") } },
    },
  };

  it("names each failing field, nested and array items included", () => {
    expect(
      validateFormValues(fields, {
        handle: "ad",
        address: { city: "" },
        tags: [{ label: "x" }, { label: "" }],
      }),
    ).toEqual({
      handle: "At least 3 characters.",
      "address.city": "Required",
      "tags.1.label": "Empty",
    });
  });

  it("is empty when every field passes", () => {
    expect(
      validateFormValues(fields, { handle: "ada", address: { city: "Paris" }, tags: [] }),
    ).toEqual({});
  });
});

describe("issuesToFieldErrors(): an action's schema issues", () => {
  it("places issues by the path under the argument index; keeps the rest", () => {
    const placed = issuesToFieldErrors(
      [
        { path: [0, "email"], message: "Invalid email" },
        { path: [0], message: "Bad shape" },
      ],
      new Set(["email", "handle"]),
    );
    expect(placed.errors).toEqual({ email: "Invalid email" });
    expect(placed.rest.map((issue) => issue.message)).toEqual(["Bad shape"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: answerFormPost()
// ---------------------------------------------------------------------------
describe("answerFormPost(): a no-JS post", () => {
  const MODULE = "server/signup.server.ts";
  let calls: unknown[];
  let failWith: unknown;

  const createAccount = rpc(async (values: unknown) => {
    if (failWith !== undefined) throw failWith;
    calls.push(values);
  });
  const id = rpcId(MODULE, "createAccount");

  beforeEach(() => {
    calls = [];
    failWith = undefined;
    _clearRpcRegistry();
    _clearFormDefinitions();
    registerRpcModule(MODULE, { createAccount });
  });
  afterEach(() => _clearFormDefinitions());

  const FIELDS = {
    handle: {
      value: "",
      validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
    },
    email: { value: "", validate: (v: string) => (v.includes("@") ? null : "Not an email.") },
  };
  type SignupForm = FormInstance<typeof FIELDS>;

  function makeForm(): SignupForm {
    return form({ fields: FIELDS, action: createAccount, redirect: "/welcome" });
  }

  function Page(f: SignupForm): Node {
    const fields = f as unknown as Record<string, { error: string | null }>;
    return h(
      Form as never,
      { of: f } as never,
      h("input", { "bind:value": f.handle }),
      h(
        "p",
        { class: "handle-error" },
        compute(() => fields.handle.error ?? ""),
      ),
      h("input", { "bind:value": f.email }),
      h(
        "p",
        { class: "email-error" },
        compute(() => fields.email.error ?? ""),
      ),
      h(
        "p",
        { class: "submit-error" },
        compute(() => (f.submitError as Error | null)?.message ?? ""),
      ),
    );
  }

  function post(entries: [string, string][], url = "http://localhost/signup"): Request {
    return new Request(url, { method: "POST", body: body(entries) });
  }

  // A GET of the page: <Form> registers what the page's posts are decoded against.
  async function show(f: { submit(): Promise<void> }, page = "/signup"): Promise<void> {
    await runWithServerUrl(new Request(`http://localhost${page}`), page, () =>
      renderToString(() => h(Form as never, { of: f } as never)),
    );
  }

  function options(
    request: Request,
    made: { form?: SignupForm },
    extra: Partial<FormPostOptions> = {},
  ): FormPostOptions & { discovers: number } {
    const result = {
      page: "/signup",
      discovers: 0,
      async discover(): Promise<void> {
        result.discovers++;
        made.form ??= makeForm();
        await show(made.form);
      },
      async render(status: number): Promise<Response> {
        const f = (made.form ??= makeForm());
        const html = await runWithServerUrl(request, "/signup", () =>
          renderToString(() => Page(f), { state: _formPostState() ?? {} }),
        );
        return new Response(html, { status, headers: { "x-fresh": String(_isFormPost()) } });
      },
      hideErrors: false,
      ...extra,
    };
    return result;
  }

  it("a valid post calls the action once and answers 303 to the redirect", async () => {
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const res = (await answerFormPost(request, options(request, {}))) as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/welcome");
    expect(calls).toEqual([{ handle: "ada", email: "ada@fast.dev" }]);
  });

  it("without a redirect, 303 to the same page and query", async () => {
    const plain = form({ fields: { handle: { value: "" } }, action: createAccount });
    const request = post(
      [
        [FORM_ACTION_FIELD, id],
        ["handle", "ada"],
      ],
      "http://localhost/signup?ref=x",
    );
    const res = (await answerFormPost(request, {
      ...options(request, {}),
      discover: () => show(plain),
    })) as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/signup?ref=x");
  });

  it("a function redirect is called with the action's result, kept to this site", async () => {
    const save = rpc(async (values: { slug: string }) => ({ slug: values.slug }));
    registerRpcModule("server/save.server.ts", { save });
    const saveId = rpcId("server/save.server.ts", "save");
    for (const [slug, location] of [
      ["hello", "/articles/hello"],
      ["/evil.example", "/"],
    ]) {
      const f = form({
        fields: { slug: { value: "" } },
        action: save,
        redirect: (result: { slug: string }) =>
          `/${slug === "hello" ? "articles/" : ""}${result.slug}`,
      });
      await show(f);
      const request = post([
        [FORM_ACTION_FIELD, saveId],
        ["slug", slug],
      ]);
      const res = (await answerFormPost(request, options(request, {}))) as Response;
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(location);
    }
  });

  it("an invalid post is a 422 re-render with the values kept and each error in place", async () => {
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ad"],
      ["email", "ada<script>"],
    ]);
    const res = (await answerFormPost(request, options(request, {}))) as Response;
    expect(res.status).toBe(422);
    expect(res.headers.get("x-fresh")).toBe("true");
    const html = await res.text();
    expect(html).toContain('value="ad" name="handle"');
    expect(html).toContain('value="ada<script>" name="email"');
    expect(html).toMatch(/<p class="handle-error"[^>]*>(<!--[^>]*-->)?At least 3 characters\./);
    expect(html).toMatch(/<p class="email-error"[^>]*>(<!--[^>]*-->)?Not an email\./);
    expect(html).toContain(`"form:${id}"`);
    expect(calls).toEqual([]);
  });

  it("an Error the action throws is a 400 re-render showing submitError", async () => {
    failWith = new Error("That handle is taken.");
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const res = (await answerFormPost(request, options(request, {}))) as Response;
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toMatch(/<p class="submit-error"[^>]*>(<!--[^>]*-->)?That handle is taken\./);
    expect(html).toContain('value="ada" name="handle"');
  });

  it("with errors hidden, an unexpected throw shows the generic message; error() keeps its own", async () => {
    failWith = new Error("SELECT * FROM secrets");
    const logged: unknown[] = [];
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const hidden = await answerFormPost(
      request,
      options(request, {}, { hideErrors: true, onError: (e) => logged.push(e) }),
    );
    const text = await (hidden as Response).text();
    expect(text).not.toContain("SELECT");
    expect(text).toContain("Internal Server Error");
    expect(logged).toEqual([failWith]);

    failWith = error(409, "That handle is taken.");
    const again = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const shown = await answerFormPost(again, options(again, {}, { hideErrors: true }));
    expect(await (shown as Response).text()).toContain("That handle is taken.");
  });

  it("the action's schema issues are field errors, 422", async () => {
    failWith = validationError([{ path: [0, "email"], message: "Use your work email." }]);
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const res = (await answerFormPost(request, options(request, {}))) as Response;
    expect(res.status).toBe(422);
    expect(await res.text()).toMatch(
      /<p class="email-error"[^>]*>(<!--[^>]*-->)?Use your work email\./,
    );
  });

  it("an unknown action id is refused before any app code runs", async () => {
    const request = post([
      [FORM_ACTION_FIELD, "f".repeat(32)],
      ["handle", "ada"],
    ]);
    const opts = options(request, {});
    const res = (await answerFormPost(request, opts)) as Response;
    expect(res.status).toBe(400);
    expect(opts.discovers).toBe(0);
    expect(calls).toEqual([]);
  });

  it("a registered function no form on the page uses is refused", async () => {
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
    ]);
    const res = (await answerFormPost(request, {
      ...options(request, {}),
      discover: () => show(makeForm(), "/elsewhere"),
    })) as Response;
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("a page not rendered since start is rendered once to find its form", async () => {
    const entries: [string, string][] = [
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ];
    const first = post(entries);
    const opts = options(first, {});
    expect(((await answerFormPost(first, opts)) as Response).status).toBe(303);
    expect(opts.discovers).toBe(1);
    const second = post(entries);
    const again = options(second, {});
    expect(((await answerFormPost(second, again)) as Response).status).toBe(303);
    expect(again.discovers).toBe(0);
  });

  it("each page's post is decoded by the form that page showed", async () => {
    await show(makeForm(), "/signup");
    await show(form({ fields: { handle: { value: "" } }, action: createAccount }), "/other");
    const request = post(
      [
        [FORM_ACTION_FIELD, id],
        ["handle", "ada"],
      ],
      "http://localhost/other",
    );
    const res = (await answerFormPost(request, {
      ...options(request, {}),
      page: "/other",
    })) as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/other");
    expect(calls).toEqual([{ handle: "ada" }]);
  });

  it("a body that is not a form, or names no action, is not a form post", async () => {
    const json = new Request("http://localhost/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(await answerFormPost(json, options(json, {}))).toBeNull();
    const plain = post([["handle", "ada"]]);
    expect(await answerFormPost(plain, options(plain, {}))).toBeNull();
  });

  it("values over the JSON body guard's limits are refused before the action", async () => {
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "a".repeat(2_000_000)],
      ["email", "ada@fast.dev"],
    ]);
    const res = (await answerFormPost(request, options(request, {}))) as Response;
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("the action runs with Fast.server populated from the post", async () => {
    let seen: string | undefined;
    const watch = rpc(async () => {
      seen = serverStorage.getStore()?.request.headers.get("x-who") ?? undefined;
    });
    registerRpcModule("server/watch.server.ts", { watch });
    const request = new Request("http://localhost/signup", {
      method: "POST",
      headers: { "x-who": "ada" },
      body: body([[FORM_ACTION_FIELD, rpcId("server/watch.server.ts", "watch")]]),
    });
    const res = await answerFormPost(request, {
      ...options(request, {}),
      discover: () => show(form({ fields: {}, action: watch })),
    });
    expect((res as Response).status).toBe(303);
    expect(seen).toBe("ada");
  });
});
