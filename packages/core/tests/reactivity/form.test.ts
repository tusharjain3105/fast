import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { bind, form } from "../../src/reactivity/form";

beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Task 1: form() factory — field initialization and dirty tracking
// ---------------------------------------------------------------------------
describe("form() — factory and field initialization", () => {
  it("initializes field.value from config", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    expect(f.name.value).toBe("alice");
  });

  it("initializes field.error to null", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.name.error).toBeNull();
  });

  it("initializes field.touched to false", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.name.touched).toBe(false);
  });

  it("initializes field.dirty to false", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.name.dirty).toBe(false);
  });

  it("field.dirty becomes true when value changes from initial", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    f.name.value = "bob";
    expect(f.name.dirty).toBe(true);
  });

  it("field.dirty reverts to false when value is restored to initial", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    f.name.value = "bob";
    f.name.value = "alice";
    expect(f.name.dirty).toBe(false);
  });

  it("form.valid is true initially when no validators are defined", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.valid).toBe(true);
  });

  it("form.submitting is false initially", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.submitting).toBe(false);
  });

  it("form.submitError is null initially", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(f.submitError).toBeNull();
  });

  it("field.value is reactive — changing it is observable", () => {
    const f = form({ fields: { count: { value: 0 } } });
    expect(f.count.value).toBe(0);
    f.count.value = 42;
    expect(f.count.value).toBe(42);
  });

  it("multiple fields are all initialized correctly", () => {
    const f = form({
      fields: {
        email: { value: "" },
        age: { value: 0 },
        active: { value: true },
      },
    });
    expect(f.email.value).toBe("");
    expect(f.age.value).toBe(0);
    expect(f.active.value).toBe(true);
    expect(f.email.dirty).toBe(false);
    expect(f.age.dirty).toBe(false);
  });

  it("TypeScript: field.value type matches initial value type", () => {
    const f = form({ fields: { name: { value: "hello" } } });
    // Compile-time check: should be string
    const val: string = f.name.value;
    expect(val).toBe("hello");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Validation — validateOn modes
// ---------------------------------------------------------------------------
describe("form() — validateOn: 'change'", () => {
  it("validates on value change", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid email"),
          validateOn: "change",
        },
      },
    });

    expect(f.email.error).toBeNull();
    f.email.value = "notanemail";
    expect(f.email.error).toBe("Invalid email");
    f.email.value = "valid@test.com";
    expect(f.email.error).toBeNull();
  });

  it("does NOT validate before any value change", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "change",
        },
      },
    });

    // No change yet — error should still be null
    expect(f.email.error).toBeNull();
  });
});

describe("form() — validateOn: 'blur'", () => {
  it("validates on first touch (blur)", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "blur",
        },
      },
    });

    // Change value without blur — no validation in blur mode
    f.email.value = "something";
    expect(f.email.error).toBeNull();

    // Reset to empty (invalid) value, then blur — validation runs with current empty value
    f.email.value = "";
    f.email.touched = true; // simulate blur
    expect(f.email.error).toBe("Required");
  });

  it("does NOT validate before blur", () => {
    const f = form({
      fields: {
        name: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "blur",
        },
      },
    });

    f.name.value = "changed";
    expect(f.name.error).toBeNull();
  });

  it("does NOT re-validate on subsequent value changes after blur", () => {
    const f = form({
      fields: {
        name: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "blur",
        },
      },
    });

    f.name.touched = true; // blur — validates with empty value
    expect(f.name.error).toBe("Required");

    // Changing value after blur does NOT re-validate in 'blur' mode
    f.name.value = "alice";
    expect(f.name.error).toBe("Required");
  });
});

describe("form() — validateOn: 'blur+change'", () => {
  it("validates on blur", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "blur+change",
        },
      },
    });

    f.email.touched = true;
    expect(f.email.error).toBe("Invalid");
  });

  it("re-validates on change after blur", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "blur+change",
        },
      },
    });

    f.email.touched = true;
    expect(f.email.error).toBe("Invalid");

    f.email.value = "valid@test.com";
    expect(f.email.error).toBeNull();

    f.email.value = "bad";
    expect(f.email.error).toBe("Invalid");
  });

  it("does NOT validate on change before blur", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "blur+change",
        },
      },
    });

    f.email.value = "notvalid";
    expect(f.email.error).toBeNull();
  });
});

describe("form() — validateOn: 'submit'", () => {
  it("does NOT validate on value change", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "submit",
        },
      },
    });

    f.email.value = "invalid";
    expect(f.email.error).toBeNull();
  });

  it("does NOT validate on blur", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "submit",
        },
      },
    });

    f.email.value = "invalid";
    f.email.touched = true;
    expect(f.email.error).toBeNull();
  });
});

describe("form() — global and field-level validateOn", () => {
  it("global validateOn applies to all fields without field-level override", () => {
    const f = form({
      fields: {
        a: { value: "", validate: (v) => (v.length > 0 ? null : "Required") },
        b: { value: "", validate: (v) => (v.length > 0 ? null : "Required") },
      },
      validateOn: "change",
    });

    // Setting to a non-initial value triggers change and validation
    f.a.value = "x";
    f.a.value = ""; // back to empty — triggers validation → "Required"
    expect(f.a.error).toBe("Required");
    f.b.value = "typed"; // non-empty → validates to null
    expect(f.b.error).toBeNull();
  });

  it("field-level validateOn overrides global", () => {
    const f = form({
      fields: {
        a: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "submit",
        },
      },
      validateOn: "change",
    });

    // Field uses 'submit' override — should NOT validate on change
    f.a.value = "";
    expect(f.a.error).toBeNull();
  });

  it("default validateOn is blur+change when not specified", () => {
    const f = form({
      fields: {
        name: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
        },
      },
    });

    // Should not validate on change before blur
    f.name.value = "";
    expect(f.name.error).toBeNull();

    // Should validate on blur
    f.name.touched = true;
    expect(f.name.error).toBe("Required");

    // Should re-validate on change after blur
    f.name.value = "alice";
    expect(f.name.error).toBeNull();
  });
});

describe("form() — valid derived field", () => {
  it("valid is false when any field has an error", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "change",
        },
      },
    });

    f.email.value = "bad";
    expect(f.valid).toBe(false);
  });

  it("valid is true when all field errors are null", () => {
    const f = form({
      fields: {
        email: {
          value: "test@example.com",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "change",
        },
      },
    });

    f.email.value = "valid@test.com";
    expect(f.valid).toBe(true);
  });

  it("valid updates reactively across multiple fields", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "change",
        },
        name: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "change",
        },
      },
    });

    f.email.value = "bad";
    f.name.value = "alice";
    expect(f.valid).toBe(false);

    f.email.value = "good@test.com";
    expect(f.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 3: submit() — validation, submitting state, clean values, error handling
// ---------------------------------------------------------------------------
describe("form() — submit()", () => {
  it("submit() validates all fields before calling onSubmit", async () => {
    let submitted = false;
    const f = form({
      fields: {
        email: { value: "", validate: (v) => (v.length > 0 ? null : "Required") },
      },
      onSubmit: async () => {
        submitted = true;
      },
    });

    await f.submit();
    expect(submitted).toBe(false);
    expect(f.email.error).toBe("Required");
  });

  it("submit() calls onSubmit when all fields pass validation", async () => {
    let submitted = false;
    const f = form({
      fields: {
        email: {
          value: "test@example.com",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
        },
      },
      onSubmit: async () => {
        submitted = true;
      },
    });

    await f.submit();
    expect(submitted).toBe(true);
  });

  it("submit() calls onSubmit with clean values object (not field stores)", async () => {
    let received: Record<string, unknown> | null = null;
    const f = form({
      fields: {
        email: { value: "test@example.com" },
        name: { value: "Alice" },
      },
      onSubmit: async (values) => {
        received = values as Record<string, unknown>;
      },
    });

    await f.submit();
    expect(received as unknown as Record<string, unknown>).toEqual({
      email: "test@example.com",
      name: "Alice",
    });
  });

  it("onSubmit receives plain values (not state object references)", async () => {
    let received: unknown = null;
    const f = form({
      fields: { age: { value: 25 } },
      onSubmit: async (values) => {
        received = values;
      },
    });

    await f.submit();
    const values = received as Record<string, unknown>;
    expect(typeof values.age).toBe("number");
    expect(values.age).toBe(25);
  });

  it("submit() sets submitting: true during onSubmit", async () => {
    let submittingDuring = false;
    let resolve!: () => void;

    const f = form({
      fields: { name: { value: "Alice" } },
      onSubmit: async () => {
        submittingDuring = f.submitting;
        await new Promise<void>((res) => {
          resolve = res;
        });
      },
    });

    const submitPromise = f.submit();
    resolve();
    await submitPromise;

    expect(submittingDuring).toBe(true);
    expect(f.submitting).toBe(false);
  });

  it("submit() sets submitting: false after onSubmit resolves", async () => {
    const f = form({
      fields: { name: { value: "Alice" } },
      onSubmit: async () => {},
    });

    await f.submit();
    expect(f.submitting).toBe(false);
  });

  it("submit() sets submitError on onSubmit rejection and submitting: false", async () => {
    const f = form({
      fields: { name: { value: "Alice" } },
      onSubmit: async () => {
        throw new Error("Server error");
      },
    });

    await f.submit();
    expect(f.submitError).toBeInstanceOf(Error);
    expect((f.submitError as Error).message).toBe("Server error");
    expect(f.submitting).toBe(false);
  });

  it("submit() while submitting is a no-op — prevents double submission", async () => {
    let callCount = 0;
    let resolve!: () => void;

    const f = form({
      fields: { name: { value: "Alice" } },
      onSubmit: async () => {
        callCount++;
        await new Promise<void>((res) => {
          resolve = res;
        });
      },
    });

    const p = f.submit();
    f.submit(); // second call while submitting
    resolve();
    await p;

    expect(callCount).toBe(1);
  });

  it("submit() without onSubmit does not throw", async () => {
    const f = form({ fields: { name: { value: "Alice" } } });
    await expect(f.submit()).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Task 4: reset() — restore initial values, clear state
// ---------------------------------------------------------------------------
describe("form() — reset()", () => {
  it("restores all field values to initial", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    f.name.value = "bob";
    f.reset();
    expect(f.name.value).toBe("alice");
  });

  it("clears field.error", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "change",
        },
      },
    });
    f.email.value = "x"; // change to non-empty first
    f.email.value = ""; // change back to empty — triggers validation, sets error
    expect(f.email.error).toBe("Required");
    f.reset();
    expect(f.email.error).toBeNull();
  });

  it("clears field.touched", () => {
    const f = form({ fields: { name: { value: "" } } });
    f.name.touched = true;
    f.reset();
    expect(f.name.touched).toBe(false);
  });

  it("makes field.dirty false again", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    f.name.value = "bob";
    expect(f.name.dirty).toBe(true);
    f.reset();
    expect(f.name.dirty).toBe(false);
  });

  it("clears submitError", async () => {
    const f = form({
      fields: { name: { value: "Alice" } },
      onSubmit: async () => {
        throw new Error("fail");
      },
    });
    await f.submit();
    expect(f.submitError).not.toBeNull();
    f.reset();
    expect(f.submitError).toBeNull();
  });

  it("sets submitting to false", () => {
    const f = form({ fields: { name: { value: "Alice" } } });
    f.reset();
    expect(f.submitting).toBe(false);
  });

  it("does NOT trigger validation after reset", () => {
    const f = form({
      fields: {
        email: {
          value: "valid@test.com",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "change",
        },
      },
    });
    f.reset(); // reset to initial — should not trigger validation
    expect(f.email.error).toBeNull();
  });

  it("resets all fields in a multi-field form", () => {
    const f = form({
      fields: {
        email: { value: "initial@test.com" },
        name: { value: "initial" },
      },
    });
    f.email.value = "changed@test.com";
    f.name.value = "changed";
    f.reset();
    expect(f.email.value).toBe("initial@test.com");
    expect(f.name.value).toBe("initial");
  });

  it("allows re-validation after reset once field is touched again", () => {
    const f = form({
      fields: {
        name: {
          value: "",
          validate: (v) => (v.length > 0 ? null : "Required"),
          validateOn: "blur",
        },
      },
    });

    f.name.touched = true; // blur — validates
    expect(f.name.error).toBe("Required");

    f.reset(); // touched → false, error → null

    // After reset, touching again re-validates
    f.name.touched = true;
    expect(f.name.error).toBe("Required");
  });
});

// ---------------------------------------------------------------------------
// Task 5: bind() — field binding helper
// ---------------------------------------------------------------------------
describe("bind() — field binding helper", () => {
  it("returns value matching field.value", () => {
    const f = form({ fields: { name: { value: "alice" } } });
    const props = bind(f.name);
    expect(props.value).toBe("alice");
  });

  it("onValueChange updates field.value", () => {
    const f = form({ fields: { name: { value: "" } } });
    const props = bind(f.name);
    props.onValueChange("bob");
    expect(f.name.value).toBe("bob");
  });

  it("onValueChange sets field.touched to true", () => {
    const f = form({ fields: { name: { value: "" } } });
    const props = bind(f.name);
    props.onValueChange("bob");
    expect(f.name.touched).toBe(true);
  });

  it("onBlur sets field.touched to true", () => {
    const f = form({ fields: { name: { value: "" } } });
    const props = bind(f.name);
    props.onBlur();
    expect(f.name.touched).toBe(true);
  });

  it("onValueChange with blur+change mode triggers validation after blur", () => {
    const f = form({
      fields: {
        email: {
          value: "",
          validate: (v) => (v.includes("@") ? null : "Invalid"),
          validateOn: "blur+change",
        },
      },
    });

    const props = bind(f.email);
    props.onBlur(); // sets touched=true, triggers validation
    expect(f.email.error).toBe("Invalid");

    props.onValueChange("good@test.com"); // sets value, re-validates
    expect(f.email.error).toBeNull();
  });

  it("bind() props object has value, onValueChange, and onBlur", () => {
    const f = form({ fields: { name: { value: "test" } } });
    const props = bind(f.name);
    expect(typeof props.value).toBeDefined();
    expect(typeof props.onValueChange).toBe("function");
    expect(typeof props.onBlur).toBe("function");
  });
});
