import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _bindSource } from "../../src/dom/binding";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { bind, form } from "../../src/reactivity/form";
import { state } from "../../src/reactivity/state";
import { isStoreProxy, store } from "../../src/reactivity/store";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

function typeInto(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function blur(el: HTMLElement): void {
  el.dispatchEvent(new Event("blur"));
}

function toggle(el: HTMLInputElement, checked: boolean): void {
  el.checked = checked;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

// ---------------------------------------------------------------------------
// Task 3: h() binds two way only under bind:value and bind:checked
// ---------------------------------------------------------------------------

describe("h() - two way binding", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("writes input events back to a writable signal", () => {
    const name = state("Ada");
    const el = h("input", { "bind:value": name }) as HTMLInputElement;
    expect(el.value).toBe("Ada");
    typeInto(el, "Grace");
    expect(name.value).toBe("Grace");
  });

  it("follows programmatic writes to the signal", () => {
    const name = state("Ada");
    const el = h("input", { "bind:value": name }) as HTMLInputElement;
    name.value = "Lin";
    expect(el.value).toBe("Lin");
  });

  it("binds a textarea two way", () => {
    const body = state("");
    const el = h("textarea", { "bind:value": body }) as HTMLTextAreaElement;
    typeInto(el, "hello");
    expect(body.value).toBe("hello");
  });

  it("a writable signal on plain value= binds one way", () => {
    const name = state("Ada");
    const el = h("input", { value: name }) as HTMLInputElement;
    expect(el.value).toBe("Ada");
    typeInto(el, "typed");
    expect(name.value).toBe("Ada");
    name.value = "Lin";
    expect(el.value).toBe("Lin");
  });

  it("a form field on plain value= gets no write back", () => {
    const f = form({ fields: { name: { value: "" } } });
    const el = h("input", { value: compute(() => f.name.value) }) as HTMLInputElement;
    typeInto(el, "typed");
    expect(f.name.value).toBe("");
    expect(f.name.touched).toBe(false);
  });

  it("a Computed under bind:value throws naming the attribute", () => {
    const shown = compute(() => "Ada");
    expect(() => h("input", { "bind:value": shown })).toThrow(/bind:value/);
  });

  it("a plain value under bind:checked throws naming the attribute", () => {
    expect(() => h("input", { type: "checkbox", "bind:checked": true })).toThrow(/bind:checked/);
  });

  it("bind:value on an element that has no value throws", () => {
    expect(() => h("div", { "bind:value": state("") })).toThrow(/<div>/);
  });

  it("binds a get/set accessor box, the shape the compiler emits for a store member", () => {
    const draft = store({ handle: "ada" });
    const el = h("input", {
      "bind:value": {
        get value() {
          return draft.handle;
        },
        set value(v: string) {
          draft.handle = v;
        },
      },
    }) as HTMLInputElement;
    expect(el.value).toBe("ada");
    typeInto(el, "grace");
    expect(draft.handle).toBe("grace");
    draft.handle = "lin";
    expect(el.value).toBe("lin");
  });

  it("a plain value is static", () => {
    const el = h("input", { value: "fixed" }) as HTMLInputElement;
    typeInto(el, "typed");
    expect(el.value).toBe("typed");
  });

  it("binds checked two way as a boolean", () => {
    const done = state(false);
    const el = h("input", { type: "checkbox", "bind:checked": done }) as HTMLInputElement;
    expect(el.checked).toBe(false);
    toggle(el, true);
    expect(done.value).toBe(true);
    done.value = false;
    expect(el.checked).toBe(false);
  });

  it("sets touched on input and on blur when the box has one", () => {
    const f = form({ fields: { name: { value: "" } } });
    const el = h("input", { "bind:value": f.name }) as HTMLInputElement;
    expect(f.name.touched).toBe(false);
    blur(el);
    expect(f.name.touched).toBe(true);
    f.name.touched = false;
    typeInto(el, "x");
    expect(f.name.value).toBe("x");
    expect(f.name.touched).toBe(true);
  });

  it("drives validateOn blur: the error appears after blur", () => {
    const f = form({
      validateOn: "blur",
      fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "short" : null) } },
    });
    const el = h("input", { "bind:value": f.name }) as HTMLInputElement;
    el.value = "ab";
    blur(el);
    expect(f.name.error).toBe("short");
  });

  it("form reset() clears the bound input", () => {
    const f = form({ fields: { name: { value: "" } } });
    const el = h("input", { "bind:value": f.name }) as HTMLInputElement;
    typeInto(el, "typed");
    f.reset();
    expect(el.value).toBe("");
  });

  it("{...bind(field)} behaves like bind:value={field}", () => {
    const f = form({
      validateOn: "blur",
      fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "short" : null) } },
    });
    const el = h("input", { ...bind(f.name) }) as HTMLInputElement;
    typeInto(el, "ab");
    expect(f.name.value).toBe("ab");
    blur(el);
    expect(f.name.touched).toBe(true);
    expect(f.name.error).toBe("short");
    f.reset();
    expect(el.value).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Task 4: the control matrix
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// A bound control built inside a reactive branch: typing never rebuilds the branch
// ---------------------------------------------------------------------------

describe("h() - bind: does not subscribe the effect that builds the element", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  for (const [label, initial, typed] of [
    ["bind:value on a textarea", "", "hello"],
    ["bind:value on a number input", 1, "12"],
  ] as const) {
    it(`${label}: the branch builds once while the user types`, () => {
      const box = state<unknown>(initial);
      let builds = 0;
      const branch = compute(() => {
        builds++;
        return label.includes("textarea")
          ? h("textarea", { "bind:value": box })
          : h("input", { type: "number", "bind:value": box });
      });
      const el = branch.value as HTMLInputElement;
      const unsubscribe = branch.subscribe(() => {});
      typeInto(el, typed);
      expect(String(box.value)).toBe(typed);
      expect(builds).toBe(1);
      expect(branch.value).toBe(el);
      unsubscribe();
    });
  }

  it("bind:checked: toggling does not rebuild the branch", () => {
    const on = state(false);
    let builds = 0;
    const branch = compute(() => {
      builds++;
      return h("input", { type: "checkbox", "bind:checked": on });
    });
    const el = branch.value as HTMLInputElement;
    const unsubscribe = branch.subscribe(() => {});
    toggle(el, true);
    expect(on.value).toBe(true);
    expect(builds).toBe(1);
    unsubscribe();
  });
});

// Every bind source and every control kind, built inside a compute branch: the branch never
// depends on the bound signal, and the element still follows writes to it.
describe("h() - bind: reads nothing tracked at bind time, for every source and control", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  type Source = { box: unknown; write(v: unknown): void };
  const sources: [string, (initial: unknown) => Source][] = [
    [
      "a state() box",
      (initial) => {
        const box = state<unknown>(initial);
        return { box, write: (v) => (box.value = v) };
      },
    ],
    [
      "an imported bare identifier (_bindSource over a state)",
      (initial) => {
        const box = state<unknown>(initial);
        return {
          box: _bindSource("app.tsx:1:1", "value", () => box),
          write: (v) => (box.value = v),
        };
      },
    ],
    [
      "a store member (_bindSource wrapper)",
      (initial) => {
        const s = store({ v: initial as unknown });
        return {
          box: _bindSource(
            "app.tsx:1:1",
            "value",
            () => s.v,
            (v) => {
              s.v = v;
            },
            () => s,
          ),
          write: (v) => {
            s.v = v;
          },
        };
      },
    ],
    [
      "a form() field",
      (initial) => {
        const f = form({ fields: { v: { value: initial as string } } });
        const field = f.v as unknown as { value: unknown };
        return { box: field, write: (v) => (field.value = v) };
      },
    ],
  ];

  type Control = {
    initial: unknown;
    next: unknown;
    make(box: unknown): Node;
    shows(el: Element): unknown;
    expected: unknown;
  };
  const options = (): Node[] => [
    h("option", { value: "a" }, "A") as Node,
    h("option", { value: "b" }, "B") as Node,
  ];
  const controls: [string, Control][] = [
    [
      "text input",
      {
        initial: "a",
        next: "z",
        make: (box) => h("input", { "bind:value": box }),
        shows: (el) => (el as HTMLInputElement).value,
        expected: "z",
      },
    ],
    [
      "textarea",
      {
        initial: "a",
        next: "z",
        make: (box) => h("textarea", { "bind:value": box }),
        shows: (el) => (el as HTMLTextAreaElement).value,
        expected: "z",
      },
    ],
    [
      "checkbox",
      {
        initial: false,
        next: true,
        make: (box) => h("input", { type: "checkbox", "bind:checked": box }),
        shows: (el) => (el as HTMLInputElement).checked,
        expected: true,
      },
    ],
    [
      "radio",
      {
        initial: "a",
        next: "b",
        make: (box) => h("input", { type: "radio", value: "b", "bind:checked": box }),
        shows: (el) => (el as HTMLInputElement).checked,
        expected: true,
      },
    ],
    [
      "select",
      {
        initial: "a",
        next: "b",
        make: (box) => h("select", { "bind:value": box }, ...options()),
        shows: (el) => (el as HTMLSelectElement).value,
        expected: "b",
      },
    ],
    [
      "select multiple",
      {
        initial: ["a"],
        next: ["a", "b"],
        make: (box) => h("select", { multiple: true, "bind:value": box }, ...options()),
        shows: (el) =>
          Array.from((el as HTMLSelectElement).options)
            .filter((o) => o.selected)
            .map((o) => o.value),
        expected: ["a", "b"],
      },
    ],
  ];

  for (const [sourceLabel, makeSource] of sources) {
    for (const [controlLabel, control] of controls) {
      it(`${sourceLabel}, ${controlLabel}: builds once, and follows writes to the signal`, () => {
        const source = makeSource(control.initial);
        let builds = 0;
        const branch = compute(() => {
          builds++;
          return control.make(source.box);
        });
        const el = branch.value as Element;
        const unsubscribe = branch.subscribe(() => {});
        source.write(control.next);
        expect(builds).toBe(1);
        expect(branch.value).toBe(el);
        expect(control.shows(el)).toEqual(control.expected);
        unsubscribe();
      });
    }
  }
});

describe("h() - control matrix", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("type=number coerces to a number when the signal holds one", () => {
    const age = state<number | null>(30);
    const el = h("input", { type: "number", "bind:value": age }) as HTMLInputElement;
    expect(el.value).toBe("30");
    typeInto(el, "42");
    expect(age.value).toBe(42);
  });

  it("type=number keeps a string when the signal holds one", () => {
    const age = state("30");
    const el = h("input", { type: "number", "bind:value": age }) as HTMLInputElement;
    typeInto(el, "42");
    expect(age.value).toBe("42");
  });

  it("type=range writes a number on each input event when the signal holds one", () => {
    const volume = state(30);
    const el = h("input", { type: "range", "bind:value": volume }) as HTMLInputElement;
    expect(el.value).toBe("30");
    typeInto(el, "42");
    expect(volume.value).toBe(42);
    volume.value = 7;
    expect(el.value).toBe("7");
  });

  it("type=range keeps a string when the signal holds one", () => {
    const volume = state("30");
    const el = h("input", { type: "range", "bind:value": volume }) as HTMLInputElement;
    typeInto(el, "42");
    expect(volume.value).toBe("42");
  });

  it("type=number cleared writes null, not 0, NaN or the previous value", () => {
    const age = state<number | null>(30);
    const el = h("input", { type: "number", "bind:value": age }) as HTMLInputElement;
    typeInto(el, "");
    expect(age.value).toBeNull();
    expect(el.value).toBe("");
  });

  it("select multiple round trips an array", () => {
    const picked = state(["b"]);
    const el = h(
      "select",
      { multiple: true, "bind:value": picked },
      h("option", { value: "a" }, "A"),
      h("option", { value: "b" }, "B"),
      h("option", { value: "c" }, "C"),
    ) as HTMLSelectElement;
    const options = Array.from(el.options);
    expect(options.map((o) => o.selected)).toEqual([false, true, false]);
    options[0].selected = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(picked.value).toEqual(["a", "b"]);
    picked.value = ["c"];
    expect(options.map((o) => o.selected)).toEqual([false, false, true]);
  });

  it("select multiple with a non-array signal throws naming the attribute", () => {
    const picked = state("b");
    expect(() =>
      h("select", { multiple: true, "bind:value": picked }, h("option", { value: "b" }, "B")),
    ).toThrow(/bind:value/);
  });

  it("a single select binds its value two way", () => {
    const role = state("b");
    const el = h(
      "select",
      { "bind:value": role },
      h("option", { value: "a" }, "A"),
      h("option", { value: "b" }, "B"),
    ) as HTMLSelectElement;
    expect(el.value).toBe("b");
    el.value = "a";
    el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(role.value).toBe("a");
  });

  it("a radio group writes the selected option", () => {
    const size = state("m");
    const radios = ["s", "m", "l"].map(
      (v) =>
        h("input", {
          type: "radio",
          name: "size",
          value: v,
          "bind:checked": size,
        }) as HTMLInputElement,
    );
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
    toggle(radios[2], true);
    expect(size.value).toBe("l");
    size.value = "s";
    expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
  });

  it("a radio group value matching no option leaves every radio unselected", () => {
    const size = state("xl");
    const radios = ["s", "m", "l"].map(
      (v) =>
        h("input", {
          type: "radio",
          name: "size2",
          value: v,
          "bind:checked": size,
        }) as HTMLInputElement,
    );
    expect(radios.map((r) => r.checked)).toEqual([false, false, false]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: server render and hydration of a bind: box
// ---------------------------------------------------------------------------

describe("SSR and hydration - two way binding", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });
  afterEach(() => _setSSR(true));

  async function serverRender(App: () => Node): Promise<string> {
    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(App);
    (document.getElementById("root") as HTMLElement).innerHTML = html;
    _setSSR(false);
    _setHydrating(false);
    return html;
  }

  it("renders the box's value and binds two way after hydration", async () => {
    const f = form({ fields: { name: { value: "Ada" } } });
    function App(): Node {
      return h("input", { id: "name", "bind:value": f.name });
    }
    const html = await serverRender(App);
    expect(html).toContain('value="Ada"');
    expect(html).not.toContain("[object Object]");
    hydrateApp(App);
    const el = document.getElementById("name") as HTMLInputElement;
    typeInto(el, "Grace");
    expect(f.name.value).toBe("Grace");
    blur(el);
    expect(f.name.touched).toBe(true);
    f.name.value = "Lin";
    expect(el.value).toBe("Lin");
  });

  it("renders checked as a bare attribute only when true", async () => {
    const on = state(true);
    const off = state(false);
    function App(): Node {
      return h(
        "div",
        null,
        h("input", { id: "on", type: "checkbox", "bind:checked": on }),
        h("input", { id: "off", type: "checkbox", "bind:checked": off }),
      );
    }
    const html = await serverRender(App);
    expect(html).toMatch(/id="on"[^>]* checked[ >]/);
    expect(html).not.toMatch(/id="off"[^>]* checked/);
    hydrateApp(App);
    toggle(document.getElementById("off") as HTMLInputElement, true);
    expect(off.value).toBe(true);
  });

  it("renders a textarea box as its content", async () => {
    const body = state("hi <there>");
    function App(): Node {
      return h("textarea", { id: "body", "bind:value": body });
    }
    const html = await serverRender(App);
    expect(html).toContain(">hi &lt;there&gt;</textarea>");
  });

  it("marks the selected options of a bound select", async () => {
    const picked = state(["a", "c"]);
    function App(): Node {
      return h(
        "select",
        { id: "pick", multiple: true, "bind:value": picked },
        h("option", { value: "a" }, "A"),
        h("option", { value: "b" }, "B"),
        h("option", { value: "c" }, "C"),
      );
    }
    const html = await serverRender(App);
    expect(html).toContain('<option value="a" selected>');
    expect(html).toContain('<option value="b">');
    expect(html).toContain('<option value="c" selected>');
    hydrateApp(App);
    const el = document.getElementById("pick") as HTMLSelectElement;
    el.options[1].selected = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(picked.value).toEqual(["a", "b", "c"]);
  });

  it("renders a one way signal on plain value= without binding it", async () => {
    const name = state("Ada");
    function App(): Node {
      return h("input", { id: "plain", value: name });
    }
    const html = await serverRender(App);
    expect(html).toContain('value="Ada"');
    hydrateApp(App);
    const el = document.getElementById("plain") as HTMLInputElement;
    typeInto(el, "typed");
    expect(name.value).toBe("Ada");
  });

  it("renders and hydrates a store member box", async () => {
    const todo = store({ done: true });
    function App(): Node {
      return h("input", {
        id: "todo",
        type: "checkbox",
        "bind:checked": {
          get value() {
            return todo.done;
          },
          set value(v: boolean) {
            todo.done = v;
          },
        },
      });
    }
    const html = await serverRender(App);
    expect(html).toMatch(/id="todo"[^>]* checked[ >]/);
    expect(html).not.toContain("bind:");
    hydrateApp(App);
    toggle(document.getElementById("todo") as HTMLInputElement, false);
    expect(todo.done).toBe(false);
  });

  it("marks the matching radio checked on the server", async () => {
    const size = state("m");
    function App(): Node {
      return h(
        "div",
        null,
        ...["s", "m"].map((v) =>
          h("input", { id: `r-${v}`, type: "radio", name: "sz", value: v, "bind:checked": size }),
        ),
      );
    }
    const html = await serverRender(App);
    expect(html).toMatch(/id="r-m"[^>]* checked/);
    expect(html).not.toMatch(/id="r-s"[^>]* checked/);
  });
});

// ---------------------------------------------------------------------------
// PRD-112 Task 1: _bindSource() binds a source the compiler could not see
// ---------------------------------------------------------------------------

describe("_bindSource() - runtime binding for imported sources", () => {
  beforeEach(() => {
    _setSSRStringMode(false);
    _setSSR(false);
  });
  afterEach(() => _setSSR(true));

  // What the compiler emits for `bind:value={s.search}` with s imported.
  function bindSearch(s: { search: unknown }, at = "a.tsx:1:1"): { value: unknown } {
    return _bindSource(
      at,
      "bind:value",
      () => s.search,
      (v) => {
        s.search = v;
      },
      () => s,
    );
  }

  it("passes a state() through as itself", () => {
    const name = state("Ada");
    expect(_bindSource("a.tsx:1:1", "bind:value", () => name)).toBe(name);
  });

  it("passes a form() field through as itself", () => {
    const f = form({ fields: { name: { value: "" } } });
    expect(
      _bindSource(
        "a.tsx:1:1",
        "bind:value",
        () => f.name,
        () => {},
        () => f,
      ),
    ).toBe(f.name);
  });

  it("wraps a store member in a box that reads and writes the member", () => {
    const s = store({ search: "a" });
    const box = bindSearch(s);
    expect(box.value).toBe("a");
    box.value = "b";
    expect(s.search).toBe("b");
  });

  it("wraps a member of a nested store object", () => {
    const s = store({ filters: { search: "a" } });
    const box = bindSearch(s.filters);
    box.value = "b";
    expect(s.filters.search).toBe("b");
  });

  it("binds a wrapped store member two way through h()", () => {
    const s = store({ search: "" });
    const el = h("input", { "bind:value": bindSearch(s) }) as HTMLInputElement;
    typeInto(el, "hello");
    expect(s.search).toBe("hello");
    s.search = "bye";
    expect(el.value).toBe("bye");
  });

  it("reads the source untracked, so the enclosing effect does not subscribe", () => {
    const s = store({ search: "" });
    let runs = 0;
    const c = compute(() => {
      runs++;
      return bindSearch(s);
    });
    c.subscribe(() => {});
    const before = runs;
    s.search = "x";
    expect(runs).toBe(before);
  });

  it("a plain value throws naming the file, line and binding", () => {
    expect(() => _bindSource("routes/page.tsx:4:10", "bind:value", () => "x")).toThrow(
      /routes\/page\.tsx:4:10.*bind:value needs something it can write to.*Got string/,
    );
  });

  it("a member of a plain object throws instead of writing into it", () => {
    const config = { search: "a" };
    expect(() => bindSearch(config, "routes/page.tsx:7:2")).toThrow(
      /routes\/page\.tsx:7:2.*bind:value needs something it can write to/,
    );
    expect(config.search).toBe("a");
  });

  it("a read only Computed throws", () => {
    const total = compute(() => 1);
    expect(() => _bindSource("p.tsx:2:3", "bind:checked", () => total)).toThrow(
      /p\.tsx:2:3.*bind:checked.*read only Computed/,
    );
  });

  it("a Computed's .value throws: its owner is not a store", () => {
    const total = compute(() => 1);
    expect(() =>
      _bindSource(
        "p.tsx:2:3",
        "bind:value",
        () => total.value,
        () => {},
        () => total,
      ),
    ).toThrow(/p\.tsx:2:3.*bind:value needs something it can write to.*Got number/);
  });
});

describe("store() - proxies are marked", () => {
  it("marks a store and its nested objects, not plain objects", () => {
    const s = store({ a: { b: [1] } });
    expect(isStoreProxy(s)).toBe(true);
    expect(isStoreProxy(s.a)).toBe(true);
    expect(isStoreProxy(s.a.b)).toBe(true);
    expect(isStoreProxy({ a: 1 })).toBe(false);
    expect(isStoreProxy(null)).toBe(false);
    expect(isStoreProxy("x")).toBe(false);
  });
});
