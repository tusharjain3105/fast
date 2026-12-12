// PRD-49: a form() posted with JavaScript off. Decoding by field type, the form's own
// validators on the server, the action id lookup, and what each outcome answers.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Form } from "../../src/dom/form";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { form, type FormInstance } from "../../src/reactivity/form";
import { FORM_ACTION_FIELD } from "../../src/reactivity/form-post";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { serverStorage } from "../../src/server/context";
import {
  _clearFormDefinitions,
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

  it("a cleared number field is null, never 0", () => {
    const decoded = decodeFormValues(fields, body([["age", ""]]));
    expect(decoded.values.age).toBeNull();
    expect(decoded.errors).toEqual({});
  });

  it("only finite decimal numbers decode, as JSON would carry them", () => {
    for (const [raw, number] of [
      ["36", 36],
      ["-1.5", -1.5],
      ["1e3", 1000],
      ["0.25", 0.25],
    ] as const) {
      const decoded = decodeFormValues(fields, body([["age", raw]]));
      expect(decoded.values.age).toBe(number);
      expect(decoded.errors).toEqual({});
    }
  });

  it("anything else in a number field is a field error, kept as typed for the re-render", () => {
    for (const raw of ["abc", "Infinity", "-Infinity", "1e999", "0x10", "1_000", "NaN", " 12"]) {
      const decoded = decodeFormValues(fields, body([["age", raw]]));
      expect(decoded.errors).toEqual({ age: "Enter a number." });
      expect(decoded.byName.get("age")).toBe(raw);
    }
  });

  it("a number array refuses any value that is not a finite decimal number", () => {
    const numbers = { scores: { value: [0] } };
    expect(
      decodeFormValues(
        numbers,
        body([
          ["scores", "1"],
          ["scores", "2.5"],
        ]),
      ).values,
    ).toEqual({
      scores: [1, 2.5],
    });
    const bad = decodeFormValues(
      numbers,
      body([
        ["scores", "1"],
        ["scores", "x"],
      ]),
    );
    expect(bad.errors).toEqual({ scores: "Enter a number." });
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
  const other = rpc(async () => {});

  beforeEach(() => {
    calls = [];
    failWith = undefined;
    _clearRpcRegistry();
    _clearFormDefinitions();
    registerRpcModule(MODULE, { createAccount, other });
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

  // A render of the page: <Form> records what the page's posts are decoded against.
  async function show(
    f: { submit(): Promise<void> },
    page = "/signup",
    request = new Request(`http://localhost${page}`),
  ): Promise<void> {
    await runWithServerUrl(request, page, () =>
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
      async discover(fresh: Request): Promise<void> {
        result.discovers++;
        made.form ??= makeForm();
        await show(made.form, "/signup", fresh);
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
      discover: (fresh) => show(plain, "/signup", fresh),
    })) as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/signup?ref=x");
  });

  it("a function redirect is called with the action's result, kept to this site", async () => {
    const save = rpc(async (values: { to: string }) => ({ to: values.to }));
    registerRpcModule("server/save.server.ts", { save });
    const saveId = rpcId("server/save.server.ts", "save");
    const cases: [string, string][] = [
      ["/articles/hello", "/articles/hello"],
      ["//evil.com", "/"],
      ["/\\evil.com", "/"],
      ["https://evil.com", "/"],
      ["/%2F%2Fevil.com", "/%2F%2Fevil.com"],
      ["\t//evil.com", "/"],
      ["/a/../..//evil.com", "/"],
    ];
    for (const [to, location] of cases) {
      const request = post([
        [FORM_ACTION_FIELD, saveId],
        ["to", to],
      ]);
      const res = (await answerFormPost(request, {
        ...options(request, {}),
        discover: (fresh) =>
          show(
            form({
              fields: { to: { value: "" } },
              action: save,
              redirect: (result: { to: string }) => result.to,
            }),
            "/signup",
            fresh,
          ),
      })) as Response;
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
    expect(html).toContain('value="ada&lt;script&gt;" name="email"');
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
      // The page renders a form, but not one with this action.
      discover: (fresh) => show(form({ fields: {}, action: other }), "/signup", fresh),
    })) as Response;
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("a form made per render is found by rendering the page for each post", async () => {
    const entries: [string, string][] = [
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ];
    for (let n = 0; n < 2; n++) {
      const request = post(entries);
      const opts = options(request, {});
      expect(((await answerFormPost(request, opts)) as Response).status).toBe(303);
      expect(opts.discovers).toBe(1);
    }
  });

  it("a module-level form, the same instance on two requests' renders, skips the render", async () => {
    const shared = makeForm();
    await show(shared, "/signup", new Request("http://localhost/signup"));
    await show(shared, "/signup", new Request("http://localhost/signup"));
    const request = post([
      [FORM_ACTION_FIELD, id],
      ["handle", "ada"],
      ["email", "ada@fast.dev"],
    ]);
    const opts = options(request, { form: shared });
    expect(((await answerFormPost(request, opts)) as Response).status).toBe(303);
    expect(opts.discovers).toBe(0);
  });

  it("each visitor's post runs the closures of a render for their own request", async () => {
    const save = rpc(async () => {});
    registerRpcModule("server/visit.server.ts", { save });
    const saveId = rpcId("server/visit.server.ts", "save");
    const VISIT_FIELDS = { handle: { value: "" } };
    // Made in the component, closing over who is asking.
    const visitorForm = (): FormInstance<typeof VISIT_FIELDS> => {
      const who = serverStorage.getStore()?.request.headers.get("x-user") ?? "nobody";
      return form({
        fields: {
          handle: { value: "", validate: (v: string) => (v === who ? null : `Must be ${who}.`) },
        },
        action: save,
        redirect: () => `/u/${who}`,
      });
    };
    const as = (user: string, method = "GET", handle?: string): Request =>
      new Request("http://localhost/visit", {
        method,
        headers: { "x-user": user },
        body:
          handle === undefined
            ? undefined
            : body([
                [FORM_ACTION_FIELD, saveId],
                ["handle", handle],
              ]),
      });
    const page = (f: ReturnType<typeof visitorForm>): Node =>
      h(Form as never, { of: f } as never, h("input", { "bind:value": f.handle }));
    const visit = (request: Request): Promise<string> =>
      runWithServerUrl(request, "/visit", () => renderToString(() => page(visitorForm())));
    const answer = async (request: Request): Promise<Response> =>
      (await answerFormPost(request, {
        page: "/visit",
        discover: async (fresh) => {
          await visit(fresh);
        },
        render: async (status, fresh) => new Response(await visit(fresh), { status }),
        hideErrors: false,
      })) as Response;

    await visit(as("ada"));
    await visit(as("bob"));
    const ada = await answer(as("ada", "POST", "ada"));
    expect(ada.status).toBe(303);
    expect(ada.headers.get("location")).toBe("/u/ada");
    const bob = await answer(as("bob", "POST", "bob"));
    expect(bob.headers.get("location")).toBe("/u/bob");
    await visit(as("bob"));
    const wrong = await answer(as("ada", "POST", "bob"));
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('value="bob"');
  });

  it("an action not on the page costs one render per post, then a 400", async () => {
    for (let n = 0; n < 3; n++) {
      const request = post([
        [FORM_ACTION_FIELD, id],
        ["handle", "ada"],
      ]);
      const opts = options(request, {}, {});
      opts.discover = async (fresh) => {
        opts.discovers++;
        await show(form({ fields: {}, action: other }), "/signup", fresh);
      };
      expect(((await answerFormPost(request, opts)) as Response).status).toBe(400);
      expect(opts.discovers).toBe(1);
    }
    expect(calls).toEqual([]);
  });

  it("each render gets a request whose body it can still read", async () => {
    const read: string[] = [];
    const entries: [string, string][] = [
      [FORM_ACTION_FIELD, id],
      ["handle", "ad"],
      ["email", "ada@fast.dev"],
    ];
    const request = post(entries);
    const base = options(request, {});
    const res = (await answerFormPost(request, {
      ...base,
      async discover(fresh) {
        read.push(String((await fresh.formData()).get("handle")));
        await base.discover(fresh);
      },
      async render(status, fresh) {
        read.push(String((await fresh.formData()).get("handle")));
        return base.render(status, fresh);
      },
    })) as Response;
    expect(res.status).toBe(422);
    expect(read).toEqual(["ad", "ad"]);
  });

  it("each page's post is decoded by the form that page shows", async () => {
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
      discover: (fresh) =>
        show(form({ fields: { handle: { value: "" } }, action: createAccount }), "/other", fresh),
    })) as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/other");
    expect(calls).toEqual([{ handle: "ada" }]);
  });

  it("a bad number never reaches the action: 422 with the field's error", async () => {
    const save = rpc(async (values: unknown) => {
      calls.push(values);
    });
    registerRpcModule("server/numbers.server.ts", { save });
    const request = post([
      [FORM_ACTION_FIELD, rpcId("server/numbers.server.ts", "save")],
      ["age", "1e999"],
    ]);
    const ages = form({ fields: { age: { value: 0 } }, action: save });
    const res = (await answerFormPost(request, {
      ...options(request, {}),
      discover: (fresh) => show(ages, "/signup", fresh),
      render: async (status, fresh) =>
        new Response(
          await runWithServerUrl(fresh, "/signup", () =>
            renderToString(() =>
              h(
                Form as never,
                { of: ages } as never,
                h("input", { type: "number", "bind:value": ages.age }),
                h(
                  "p",
                  { class: "age-error" },
                  compute(() => ages.age.error ?? ""),
                ),
              ),
            ),
          ),
          { status },
        ),
    })) as Response;
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('value="1e999"');
    expect(html).toMatch(/<p class="age-error"[^>]*>(<!--[^>]*-->)?Enter a number\./);
    expect(calls).toEqual([]);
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
      discover: (fresh) => show(form({ fields: {}, action: watch }), "/signup", fresh),
    });
    expect((res as Response).status).toBe(303);
    expect(seen).toBe("ada");
  });
});
