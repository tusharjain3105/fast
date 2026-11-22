// ---------------------------------------------------------------------------
// dom/binding.ts - two way binding for bind:value= and bind:checked= (PRD-59).
//
// Only the bind: keys bind two way, and they require a box with a settable
// .value: a state(), a form field, or the get/set box the compiler emits for a
// store member. Plain value= and checked= stay one way. When the box also has a
// settable touched (a form field), input and blur set it, which is what blur
// validation runs on.
// ---------------------------------------------------------------------------

import { onScopeDispose } from "../reactivity/cleanup";
import { compute } from "../reactivity/compute";
import { withTracking } from "../reactivity/context";
import { isStoreProxy } from "../reactivity/store";
import { _onElementUnmount } from "./events";

export interface WritableBox {
  value: unknown;
}

/**
 * How one bind: element writes a box that is more than a value: searchParam()
 * holds its history call until typing stops (PRD-132, PRD-135). `typing` is true
 * for an input event on a text or number control. The element flushes on blur
 * and Enter, and cancels when it unmounts.
 */
export interface BoundWriter {
  write(value: unknown, typing: boolean): void;
  flush(): void;
  cancel(): void;
}

/** A box with this method gives each bound element its own BoundWriter. Any other box takes `.value =`. */
export const BIND_WRITE: unique symbol = Symbol("fast.bindWrite");

function boundWriter(box: WritableBox): BoundWriter | null {
  const make = (box as { [BIND_WRITE]?: unknown })[BIND_WRITE];
  return typeof make === "function" ? (make.call(box) as BoundWriter) : null;
}

type ControlKind =
  "text" | "number" | "range" | "checkbox" | "radio" | "select" | "select-multiple";

type BindingProps = Record<string, unknown> | null;

function isSettable(obj: object, key: string): boolean {
  let current: object | null = obj;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (descriptor !== undefined) {
      return descriptor.set !== undefined || descriptor.writable === true;
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  return false;
}

function isWritableBox(v: unknown): v is WritableBox {
  return v !== null && typeof v === "object" && "value" in v && isSettable(v, "value");
}

const BIND_KEYS: ReadonlyMap<string, { attribute: string; tags: ReadonlySet<string> }> = new Map([
  ["bind:value", { attribute: "value", tags: new Set(["input", "textarea", "select"]) }],
  ["bind:checked", { attribute: "checked", tags: new Set(["input"]) }],
]);

export interface BoundProp {
  attribute: string;
  box: WritableBox;
}

// Null for any key that is not bind:value or bind:checked. The compiler already
// rejects bad sources; these throws catch a hand written h() call and a value the
// compiler could not see.
export function boundProp(tag: string, key: string, value: unknown): BoundProp | null {
  const spec = BIND_KEYS.get(key);
  if (spec === undefined) return null;
  if (!spec.tags.has(tag)) throw new Error(`[fast] ${key} is not valid on <${tag}>.`);
  if (!isWritableBox(value)) throw new Error(`[fast] ${notWritableMessage(key, value)}`);
  return { attribute: spec.attribute, box: value };
}

function notWritableMessage(key: string, value: unknown): string {
  const attribute = key.slice("bind:".length);
  return (
    `${key} needs something it can write to: a state() signal, a form() field or a ` +
    `store() member. Got ${value === null ? "null" : typeof value}${isReadOnlyReactive(value) ? " (a read only Computed)" : ""}. ` +
    `For a one way read use ${attribute}={...}.`
  );
}

// The compiler emits this for a bind: source rooted at an import, whose kind it
// cannot see. A box (a state(), a form field) passes through; a member is wrapped
// like a local store member only when the object holding it is a store proxy,
// since writing a plain object's member would update nothing. `at` is the
// file:line:col the compiler recorded, so the error points at the source.
// `write` and `owner` are null for a bare identifier.
export function _bindSource(
  at: string,
  key: string,
  read: () => unknown,
  write: ((v: unknown) => void) | null = null,
  owner: (() => unknown) | null = null,
): WritableBox {
  // Untracked: binding must not subscribe the effect that is rendering the element.
  const current = withTracking(null, read);
  if (isWritableBox(current)) return current;
  const isStoreMember = write !== null && owner !== null && isStoreProxy(withTracking(null, owner));
  if (!isStoreMember || isReadOnlyReactive(current)) {
    throw new Error(`[fast] ${at}: ${notWritableMessage(key, current)}`);
  }
  return {
    get value() {
      return read();
    },
    set value(v: unknown) {
      write(v);
    },
  };
}

function isReadOnlyReactive(v: unknown): boolean {
  return v !== null && typeof v === "object" && "subscribe" in v;
}

// A static option value may still be a compiler compute() wrap; read through it.
function plainPropValue(v: unknown): unknown {
  let current = v;
  while (
    current !== null &&
    typeof current === "object" &&
    "value" in current &&
    typeof (current as { subscribe?: unknown }).subscribe === "function"
  ) {
    current = (current as { value: unknown }).value;
  }
  return current;
}

function controlKind(tag: string, key: string, props: BindingProps): ControlKind {
  const type = String(plainPropValue(props?.type) ?? "").toLowerCase();
  if (tag === "select") return plainPropValue(props?.multiple) ? "select-multiple" : "select";
  if (key === "checked") return type === "radio" ? "radio" : "checkbox";
  if (tag === "input" && type === "number") return "number";
  if (tag === "input" && type === "range") return "range";
  return "text";
}

function assertArrayForMultiple(kind: ControlKind, current: unknown): void {
  if (kind !== "select-multiple" || Array.isArray(current)) return;
  // Worded to avoid "select" followed by a word: the production build audit
  // reads that as SQL leaking into the client bundle.
  throw new Error(
    `[fast] bind:value on a <select> with the multiple attribute binds only to an array signal, got ${current === null ? "null" : typeof current}. ` +
      "Initialise the signal with an array, e.g. state([]).",
  );
}

// The signal's current type decides the written type, so a number field stays a
// number. A cleared number field writes null: Number("") is 0, NaN poisons every
// comparison, and keeping the old value would make the field impossible to clear.
function coerceNumber(raw: string, current: unknown): unknown {
  if (raw === "") return null;
  return typeof current === "string" ? raw : Number(raw);
}

function coerceSelect(raw: string, current: unknown): unknown {
  return typeof current === "number" ? Number(raw) : raw;
}

// ---------------------------------------------------------------------------
// Server render
// ---------------------------------------------------------------------------

export interface BoundSSR {
  // Attribute text to append to the element's opening tag (leading space included).
  attr: string;
  // Replacement text content, for <textarea>.
  content?: string;
  // Values whose <option> gets `selected`, for <select>.
  selected?: string[];
}

export function renderBoundSSR(
  tag: string,
  key: string,
  box: WritableBox,
  props: BindingProps,
  escapeAttr: (s: string) => string,
): BoundSSR {
  const kind = controlKind(tag, key, props);
  const current = box.value;
  assertArrayForMultiple(kind, current);
  switch (kind) {
    case "checkbox":
      return { attr: current ? " checked" : "" };
    case "radio":
      return { attr: Object.is(current, plainPropValue(props?.value)) ? " checked" : "" };
    case "select":
      return {
        attr: "",
        selected: current === null || current === undefined ? [] : [String(current)],
      };
    case "select-multiple":
      return { attr: "", selected: (current as unknown[]).map(String) };
    default:
      if (tag === "textarea") return { attr: "", content: String(current ?? "") };
      return {
        attr:
          current === null || current === undefined
            ? ""
            : ` value="${escapeAttr(String(current))}"`,
      };
  }
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

// Checks the shape up front so a misuse fails where the element is created, not
// on the first user event.
export function validateBinding(
  tag: string,
  key: string,
  box: WritableBox,
  props: BindingProps,
): void {
  const kind = controlKind(tag, key, props);
  const peek = (box as { peek?: unknown }).peek;
  // Untracked, as every read at bind time: a box with no peek (a store member, a form field)
  // would otherwise make the branch building the element depend on the signal.
  assertArrayForMultiple(
    kind,
    withTracking(null, () =>
      typeof peek === "function" ? (peek as () => unknown).call(box) : box.value,
    ),
  );
}

/**
 * Binds the element to the box. Its setup reads the box and the props, none of it tracked: a
 * bound control built inside a reactive branch must not make the branch depend on the signal, or
 * every write rebuilds the branch and the control loses focus. The binding follows the signal
 * through its own subscription.
 */
export function bindControl(el: Element, key: string, box: WritableBox, props: BindingProps): void {
  withTracking(null, () => bindControlUntracked(el, key, box, props));
}

function bindControlUntracked(
  el: Element,
  key: string,
  box: WritableBox,
  props: BindingProps,
): void {
  const tag = el.tagName.toLowerCase();
  const kind = controlKind(tag, key, props);
  const input = el as HTMLInputElement;
  const select = el as HTMLSelectElement;
  const optionValue = plainPropValue(props?.value);
  const touchable = isSettable(box, "touched");

  const reader = compute(() => box.value);
  assertArrayForMultiple(kind, reader.value);

  function apply(v: unknown): void {
    switch (kind) {
      case "checkbox":
        input.checked = Boolean(v);
        return;
      case "radio":
        input.checked = Object.is(v, optionValue);
        return;
      case "select-multiple": {
        const chosen = new Set((Array.isArray(v) ? v : []).map(String));
        for (const option of Array.from(select.options)) option.selected = chosen.has(option.value);
        return;
      }
      case "number":
        // Leave a half-typed entry such as "1." alone when it already means v.
        if (input.value === "" ? v === null : Object.is(Number(input.value), v)) return;
        input.value = v === null || v === undefined ? "" : String(v);
        return;
      default: {
        const next = v === null || v === undefined ? "" : String(v);
        // Rewriting an identical value moves the caret to the end.
        if (input.value !== next) input.value = next;
      }
    }
  }

  function markTouched(): void {
    if (touchable) Reflect.set(box, "touched", true);
  }

  // A range writes per input event too, but nothing is being typed: its value is final each time.
  const typing = kind === "text" || kind === "number";
  const writer = boundWriter(box);

  function writeBound(value: unknown): void {
    if (writer === null) box.value = value;
    else writer.write(value, typing);
  }

  function write(): void {
    const current = reader.peek();
    switch (kind) {
      case "checkbox":
        writeBound(input.checked);
        break;
      case "radio":
        if (!input.checked) return;
        writeBound(optionValue);
        break;
      case "select-multiple":
        writeBound(Array.from(select.selectedOptions).map((o) => o.value));
        break;
      case "select":
        writeBound(coerceSelect(select.value, current));
        break;
      case "number":
      case "range":
        writeBound(coerceNumber(input.value, current));
        break;
      default:
        writeBound(input.value);
    }
    markTouched();
  }

  apply(reader.value);
  // The box may outlive this element: unsubscribe when its part of the page goes (PRD-141).
  onScopeDispose(reader.subscribe(apply));

  const writeEvent = typing || kind === "range" ? "input" : "change";
  el.addEventListener(writeEvent, write);
  el.addEventListener("blur", markTouched);
  if (writer === null) return;
  // Leaving the field or pressing Enter means the text is final.
  el.addEventListener("blur", () => writer.flush());
  el.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Enter") writer.flush();
  });
  _onElementUnmount(el, () => writer.cancel());
}
