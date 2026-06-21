import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { form } from "../../src/reactivity/form";

// Local alias used to access nested/array fields that the generic FormInstance
// type does not model (nested groups and array fields use runtime-built shapes).
// The index signature returns AnyForm so chained property accesses (e.g.
// f.address.city.value) type-check without requiring intermediate casts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyForm = any;

beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Task 1: Nested object fields
// ---------------------------------------------------------------------------
describe("form() — nested object fields", () => {
  it("nested field access mirrors definition structure", () => {
    const f = form({
      fields: {
        address: {
          city: { value: "Paris" },
          zip: { value: "75000" },
        },
      },
    });
    const fa = f as unknown as AnyForm;
    expect((fa.address as AnyForm).city.value).toBe("Paris");
    expect((fa.address as AnyForm).zip.value).toBe("75000");
  });

  it("nested field.value is reactive", () => {
    const f = form({
      fields: { address: { city: { value: "" } } },
    }) as unknown as AnyForm;
    f.address.city.value = "Berlin";
    expect(f.address.city.value).toBe("Berlin");
  });

  it("nested field.error is null initially", () => {
    const f = form({
      fields: { address: { city: { value: "" } } },
    }) as unknown as AnyForm;
    expect(f.address.city.error).toBeNull();
  });

  it("nested field.touched is false initially", () => {
    const f = form({
      fields: { address: { city: { value: "" } } },
    }) as unknown as AnyForm;
    expect(f.address.city.touched).toBe(false);
  });

  it("nested field.dirty is false initially and becomes true on change", () => {
    const f = form({
      fields: { address: { city: { value: "Paris" } } },
    }) as unknown as AnyForm;
    expect(f.address.city.dirty).toBe(false);
    f.address.city.value = "Lyon";
    expect(f.address.city.dirty).toBe(true);
  });

  it("nested field validation runs on validateOn: change", () => {
    const f = form({
      fields: {
        address: {
          zip: {
            value: "",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
            validateOn: "change" as const,
          },
        },
      },
    }) as unknown as AnyForm;
    f.address.zip.value = "123";
    expect(f.address.zip.error).toBe("Invalid ZIP");
    f.address.zip.value = "12345";
    expect(f.address.zip.error).toBeNull();
  });

  it("form.valid is false when a nested field has an error", () => {
    const f = form({
      fields: {
        name: { value: "Alice" },
        address: {
          zip: {
            value: "",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
            validateOn: "change" as const,
          },
        },
      },
    }) as unknown as AnyForm;
    f.address.zip.value = "bad";
    expect(f.valid).toBe(false);
  });

  it("form.valid is true when all nested fields are error-free", () => {
    const f = form({
      fields: {
        address: {
          zip: {
            value: "12345",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
            validateOn: "change" as const,
          },
        },
      },
    }) as unknown as AnyForm;
    expect(f.valid).toBe(true);
  });

  it("deeply nested fields (3 levels) work correctly", () => {
    const f = form({
      fields: {
        user: {
          profile: {
            name: { value: "Alice" },
          },
        },
      },
    }) as unknown as AnyForm;
    expect(f.user.profile.name.value).toBe("Alice");
    f.user.profile.name.value = "Bob";
    expect(f.user.profile.name.value).toBe("Bob");
  });

  it("mix of flat and nested fields on same form", () => {
    const f = form({
      fields: {
        title: { value: "Hello" },
        address: {
          city: { value: "Paris" },
        },
      },
    }) as unknown as AnyForm;
    expect(f.title.value).toBe("Hello");
    expect(f.address.city.value).toBe("Paris");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Array field type
// ---------------------------------------------------------------------------
describe("form() — array field type", () => {
  it("creates initial array items with correct field values", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice", email: "alice@ex.com" }],
          fields: {
            name: { value: "" },
            email: { value: "" },
          },
        },
      },
    }) as unknown as AnyForm;
    expect(f.contacts[0].name.value).toBe("Alice");
    expect(f.contacts[0].email.value).toBe("alice@ex.com");
  });

  it("contacts.length equals initial item count", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [
            { name: "A", email: "" },
            { name: "B", email: "" },
          ],
          fields: { name: { value: "" }, email: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    expect(f.contacts.length).toBe(2);
  });

  it("creates empty array when initial is omitted", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    expect(f.contacts.length).toBe(0);
  });

  it("item uses field default value when initial does not provide it", () => {
    const f = form({
      fields: {
        items: {
          type: "array" as const,
          initial: [{}],
          fields: { label: { value: "default-label" } },
        },
      },
    }) as unknown as AnyForm;
    expect(f.items[0].label.value).toBe("default-label");
  });

  it("array item field.error is null initially", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ email: "alice@ex.com" }],
          fields: { email: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    expect(f.contacts[0].email.error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 3: Array operations — add / remove / move
// ---------------------------------------------------------------------------
describe("form() — array operations", () => {
  it("add() increases length by 1", () => {
    const f = form({
      fields: {
        tags: {
          type: "array" as const,
          fields: { text: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.tags.add({ text: "hello" });
    expect(f.tags.length).toBe(1);
  });

  it("add() with values sets correct field values on new item", () => {
    const f = form({
      fields: {
        tags: {
          type: "array" as const,
          fields: { text: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.tags.add({ text: "world" });
    expect(f.tags[0].text.value).toBe("world");
  });

  it("add() without args uses field defaults", () => {
    const f = form({
      fields: {
        tags: {
          type: "array" as const,
          fields: { text: { value: "default-text" } },
        },
      },
    }) as unknown as AnyForm;
    f.tags.add();
    expect(f.tags[0].text.value).toBe("default-text");
  });

  it("add() multiple times creates independent items", () => {
    const f = form({
      fields: {
        tags: {
          type: "array" as const,
          fields: { text: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.tags.add({ text: "first" });
    f.tags.add({ text: "second" });
    expect(f.tags.length).toBe(2);
    expect(f.tags[0].text.value).toBe("first");
    expect(f.tags[1].text.value).toBe("second");
  });

  it("remove() decreases length by 1", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "A" }, { name: "B" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.contacts.remove(0);
    expect(f.contacts.length).toBe(1);
  });

  it("remove() removes the item at the given index", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice" }, { name: "Bob" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.contacts.remove(0);
    expect(f.contacts[0].name.value).toBe("Bob");
  });

  it("remove() removes middle item correctly", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice" }, { name: "Bob" }, { name: "Carol" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.contacts.remove(1);
    expect(f.contacts.length).toBe(2);
    expect(f.contacts[0].name.value).toBe("Alice");
    expect(f.contacts[1].name.value).toBe("Carol");
  });

  it("move() reorders items", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice" }, { name: "Bob" }, { name: "Carol" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    f.contacts.move(0, 2);
    expect(f.contacts[0].name.value).toBe("Bob");
    expect(f.contacts[1].name.value).toBe("Carol");
    expect(f.contacts[2].name.value).toBe("Alice");
  });

  it("move() preserves store identity — same object reference after reorder", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice" }, { name: "Bob" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    const originalFirst = f.contacts[0];
    f.contacts.move(0, 1);
    // Item that was at [0] is now at [1]
    expect(f.contacts[1]).toBe(originalFirst);
  });
});

// ---------------------------------------------------------------------------
// Task 4: Per-item reactive state
// ---------------------------------------------------------------------------
describe("form() — per-item reactive state", () => {
  it("items are independent — error on item[0] does not affect item[1]", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ email: "a@ex.com" }, { email: "b@ex.com" }],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.includes("@") ? null : "Invalid"),
              validateOn: "change" as const,
            },
          },
        },
      },
    }) as unknown as AnyForm;
    f.contacts[0].email.value = "notanemail";
    expect(f.contacts[0].email.error).toBe("Invalid");
    expect(f.contacts[1].email.error).toBeNull();
  });

  it("each item has its own .valid computed", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{}, {}],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.includes("@") ? null : "Invalid"),
              validateOn: "change" as const,
            },
          },
        },
      },
    }) as unknown as AnyForm;
    f.contacts[0].email.value = "good@ex.com";
    f.contacts[1].email.value = "bad";
    expect(f.contacts[0].valid).toBe(true);
    expect(f.contacts[1].valid).toBe(false);
  });

  it("array-level valid is true when all items have no errors", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{}, {}],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.length > 0 ? null : "Required"),
              validateOn: "change" as const,
            },
          },
        },
      },
    }) as unknown as AnyForm;
    f.contacts[0].email.value = "x";
    f.contacts[1].email.value = "y";
    expect(f.contacts.valid).toBe(true);
  });

  it("array-level valid is false when any item has an error", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{}],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.length > 0 ? null : "Required"),
              validateOn: "change" as const,
            },
          },
        },
      },
    }) as unknown as AnyForm;
    // Trigger a change to empty to trigger validation
    f.contacts[0].email.value = "x";
    f.contacts[0].email.value = "";
    expect(f.contacts.valid).toBe(false);
  });

  it("form.valid accounts for array item errors", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{}],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.length > 0 ? null : "Required"),
              validateOn: "change" as const,
            },
          },
        },
      },
    }) as unknown as AnyForm;
    f.contacts[0].email.value = "x";
    f.contacts[0].email.value = "";
    expect(f.valid).toBe(false);
  });

  it("removing an item detaches it — form.length decreases and remaining items are accessible", () => {
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ name: "Alice" }, { name: "Bob" }],
          fields: { name: { value: "" } },
        },
      },
    }) as unknown as AnyForm;
    const removed = f.contacts[0];
    f.contacts.remove(0);
    expect(f.contacts.length).toBe(1);
    expect(f.contacts[0].name.value).toBe("Bob");
    // The detached item retains its state value but is no longer in the array
    expect(removed.name.value).toBe("Alice");
  });
});

// ---------------------------------------------------------------------------
// Task 5: Deep validation in submit()
// ---------------------------------------------------------------------------
describe("form() — deep validation in submit()", () => {
  it("submit() validates nested fields — aborts if nested field fails", async () => {
    let submitted = false;
    const f = form({
      fields: {
        name: { value: "Alice" },
        address: {
          zip: {
            value: "bad",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
          },
        },
      },
      onSubmit: async () => {
        submitted = true;
      },
    }) as unknown as AnyForm;
    await f.submit();
    expect(submitted).toBe(false);
    expect(f.address.zip.error).toBe("Invalid ZIP");
  });

  it("submit() sets the correct nested field error path", async () => {
    const f = form({
      fields: {
        address: {
          city: { value: "Paris" },
          zip: {
            value: "bad",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
          },
        },
      },
    }) as unknown as AnyForm;
    await f.submit();
    // city has no validator — no error
    expect(f.address.city.error).toBeNull();
    // zip has validator — error set at the zip level, not address level
    expect(f.address.zip.error).toBe("Invalid ZIP");
  });

  it("submit() validates array items — aborts if any item field fails", async () => {
    let submitted = false;
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ email: "good@ex.com" }, { email: "bad" }],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.includes("@") ? null : "Invalid email"),
            },
          },
        },
      },
      onSubmit: async () => {
        submitted = true;
      },
    }) as unknown as AnyForm;
    await f.submit();
    expect(submitted).toBe(false);
    expect(f.contacts[1].email.error).toBe("Invalid email");
    expect(f.contacts[0].email.error).toBeNull();
  });

  it("submit() succeeds when all nested and array fields are valid", async () => {
    let submitted = false;
    const f = form({
      fields: {
        name: { value: "Alice" },
        address: {
          zip: {
            value: "12345",
            validate: (v: string) => (v.length === 5 ? null : "Invalid ZIP"),
          },
        },
        contacts: {
          type: "array" as const,
          initial: [{ email: "a@ex.com" }],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.includes("@") ? null : "Invalid"),
            },
          },
        },
      },
      onSubmit: async () => {
        submitted = true;
      },
    }) as unknown as AnyForm;
    await f.submit();
    expect(submitted).toBe(true);
  });

  it("submit() validates all array items, not just the first", async () => {
    let submitted = false;
    const f = form({
      fields: {
        contacts: {
          type: "array" as const,
          initial: [{ email: "good@ex.com" }, { email: "good@ex.com" }, { email: "bad" }],
          fields: {
            email: {
              value: "",
              validate: (v: string) => (v.includes("@") ? null : "Invalid"),
            },
          },
        },
      },
      onSubmit: async () => {
        submitted = true;
      },
    }) as unknown as AnyForm;
    await f.submit();
    expect(submitted).toBe(false);
    expect(f.contacts[2].email.error).toBe("Invalid");
    expect(f.contacts[0].email.error).toBeNull();
    expect(f.contacts[1].email.error).toBeNull();
  });
});
