import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { form, redirectTarget } from "../../src/reactivity/form";
import { FIELD_NAME, fieldNameOf, formMetaOf } from "../../src/reactivity/form-post";
import { _nameRpc } from "../../src/rpc/id";
import { validationError } from "../../src/validation/error";

beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// An action as the client build hands it over: a caller stamped with its wire id.
function action<V>(
  fn: (values: V) => Promise<unknown>,
  id = "id-1",
): (values: V) => Promise<unknown> {
  _nameRpc(fn, id);
  return fn;
}

// ---------------------------------------------------------------------------
// Task 1: a form with an action names its fields
// ---------------------------------------------------------------------------
describe("form(): field names", () => {
  it("a form without an action names nothing", () => {
    const f = form({ fields: { handle: { value: "" } } });
    expect(fieldNameOf(f.handle)).toBeNull();
    expect(FIELD_NAME in (f.handle as object)).toBe(false);
  });

  it("a leaf is named by its key", () => {
    const f = form({ fields: { handle: { value: "" } }, action: action(async () => {}) });
    expect(fieldNameOf(f.handle)).toBe("handle");
  });

  it("a nested field is named by its dotted path", () => {
    const f = form({
      fields: { address: { city: { value: "" }, geo: { lat: { value: 0 } } } },
      action: action(async () => {}),
    });
    const address = f.address as { city: unknown; geo: { lat: unknown } };
    expect(fieldNameOf(address.city)).toBe("address.city");
    expect(fieldNameOf(address.geo.lat)).toBe("address.geo.lat");
  });

  it("an array item's field is named by its position, renamed when items move", () => {
    const f = form({
      fields: {
        tags: {
          type: "array",
          initial: [{ label: "a" }, { label: "b" }],
          fields: { label: { value: "" } },
        },
      },
      action: action(async () => {}),
    });
    const tags = f.tags as {
      [index: number]: { label: unknown };
      remove(index: number): void;
      add(values?: Record<string, unknown>): void;
    };
    const second = tags[1].label;
    expect(fieldNameOf(tags[0].label)).toBe("tags.0.label");
    expect(fieldNameOf(second)).toBe("tags.1.label");
    tags.remove(0);
    expect(fieldNameOf(second)).toBe("tags.0.label");
    tags.add({ label: "c" });
    expect(fieldNameOf(tags[1].label)).toBe("tags.1.label");
  });

  it("exposes the action and redirect for <Form>", () => {
    const save = action(async () => {});
    const f = form({ fields: { a: { value: "" } }, action: save, redirect: "/done" });
    expect(formMetaOf(f)?.action).toBe(save as never);
    expect(formMetaOf(f)?.redirect).toBe("/done");
  });
});

// ---------------------------------------------------------------------------
// Task 3: submit() with an action
// ---------------------------------------------------------------------------
describe("form(): submit() with an action", () => {
  it("calls the action with the values, not onSubmit", async () => {
    const calls: unknown[] = [];
    let onSubmitRan = false;
    const f = form({
      fields: { handle: { value: "ada" }, age: { value: 36 } },
      action: action(async (values) => {
        calls.push(values);
      }),
      redirect: "/welcome",
      onSubmit: () => {
        onSubmitRan = true;
      },
    });
    await f.submit();
    expect(calls).toEqual([{ handle: "ada", age: 36 }]);
    expect(onSubmitRan).toBe(false);
  });

  it("does not call the action when a validator fails", async () => {
    let ran = false;
    const f = form({
      fields: { handle: { value: "", validate: (v: string) => (v ? null : "Required") } },
      action: action(async () => {
        ran = true;
      }),
    });
    await f.submit();
    expect(ran).toBe(false);
    expect(f.handle.error).toBe("Required");
  });

  it("hands array fields over as arrays of item values", async () => {
    const calls: unknown[] = [];
    const f = form({
      fields: {
        title: { value: "Poll" },
        options: {
          type: "array",
          initial: [{ label: "x" }, { label: "y" }],
          fields: { label: { value: "" } },
        },
      },
      action: action(async (values) => {
        calls.push(values);
      }),
    });
    await f.submit();
    expect(calls).toEqual([{ title: "Poll", options: [{ label: "x" }, { label: "y" }] }]);
  });

  it("with no redirect, a successful submit resets the form as the no-JS 303 does", async () => {
    const f = form({ fields: { handle: { value: "" } }, action: action(async () => {}) });
    f.handle.value = "ada";
    await f.submit();
    expect(f.handle.value).toBe("");
  });

  it("with a redirect, the values stay while the page navigates", async () => {
    const f = form({
      fields: { handle: { value: "" } },
      action: action(async () => {}),
      redirect: "/welcome",
    });
    f.handle.value = "ada";
    await f.submit();
    expect(f.handle.value).toBe("ada");
  });

  it("onSuccess gets the action's result; not called when the action throws", async () => {
    const seen: unknown[] = [];
    const ok = form({
      fields: { handle: { value: "ada" } },
      action: action(async () => ({ id: 7 })),
      onSuccess: (result) => {
        seen.push(result);
      },
    });
    await ok.submit();
    expect(seen).toEqual([{ id: 7 }]);
    const failing = form({
      fields: { handle: { value: "ada" } },
      action: action(async () => {
        throw new Error("no");
      }),
      onSuccess: () => {
        seen.push("ran");
      },
    });
    await failing.submit();
    expect(seen).toEqual([{ id: 7 }]);
  });

  it("an Error the action throws is submitError", async () => {
    const f = form({
      fields: { handle: { value: "ada" } },
      action: action(async () => {
        throw new Error("That handle is taken.");
      }),
    });
    await f.submit();
    expect((f.submitError as Error).message).toBe("That handle is taken.");
    expect(f.submitting).toBe(false);
  });

  it("the action's schema issues land on their fields, the rest on submitError", async () => {
    const f = form({
      fields: { handle: { value: "ada" }, address: { city: { value: "" } } },
      action: action(async () => {
        throw validationError([{ path: [0, "address", "city"], message: "City is required." }]);
      }),
    });
    await f.submit();
    expect((f.address as { city: { error: string | null } }).city.error).toBe("City is required.");
    expect(f.submitError).toBeNull();

    const g = form({
      fields: { handle: { value: "ada" } },
      action: action(async () => {
        throw validationError([{ path: [0], message: "Bad shape." }]);
      }),
    });
    await g.submit();
    expect((g.submitError as Error).message).toContain("Bad shape");
  });

  it("a form without an action submits through onSubmit as before", async () => {
    const calls: unknown[] = [];
    const f = form({
      fields: { handle: { value: "ada" } },
      onSubmit: (values) => {
        calls.push(values);
      },
    });
    await f.submit();
    expect(calls).toEqual([{ handle: "ada" }]);
  });
});

describe("form(): redirect", () => {
  it("a string redirect is used as written", () => {
    expect(redirectTarget("/welcome", undefined)).toBe("/welcome");
    expect(redirectTarget(undefined, undefined)).toBeUndefined();
  });

  it("a function redirect gets the action's result", () => {
    const to = (result: { slug: string }): string => `/articles/${result.slug}?new=1`;
    expect(redirectTarget(to, { slug: "hello" })).toBe("/articles/hello?new=1");
  });

  it("a function redirect leaving this site lands on a local path", () => {
    const cases: [string, string][] = [
      ["//evil.com", "/"],
      ["/\\evil.com", "/"],
      ["https://evil.com", "/"],
      ["\t//evil.com", "/"],
      ["/a\nb", "/"],
      ["/a/../..//evil.com", "/"],
      // Percent-encoded slashes are a path segment on this site, not a host.
      ["/%2F%2Fevil.com", "/%2F%2Fevil.com"],
    ];
    for (const [to, local] of cases) expect(redirectTarget(() => to, undefined)).toBe(local);
  });
});
