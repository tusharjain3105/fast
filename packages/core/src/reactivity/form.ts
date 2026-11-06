import { navigate } from "../router/url";
import { rpcIdOf } from "../rpc/id";
import { isValidationError, type ValidationIssue } from "../validation/error";
import { compute } from "./compute";
import { _readBootState, isSSR } from "./env";
import {
  _formServerHooks,
  FIELD_NAME,
  FORM_META,
  type FormMeta,
  type PostedForm,
} from "./form-post";
import { state } from "./state";

export type ValidateOn = "blur" | "change" | "submit" | "blur+change";

export interface FormField<T> {
  value: T;
  error: string | null;
  touched: boolean;
  readonly dirty: boolean;
}

/** @deprecated Bind the field itself: `bind:value={f.name}`. */
export interface BindProps<T> {
  "bind:value": FormField<T>;
}

// Internal per-field state container.
interface InternalField<T> {
  readonly field: FormField<T>;
  readonly validate: ((v: T) => string | null) | undefined;
  readonly initialValue: T;
  readonly _value: ReturnType<typeof state<T>>;
  readonly _error: ReturnType<typeof state<string | null>>;
  readonly _touched: ReturnType<typeof state<boolean>>;
}

// A leaf field definition: has a 'value' key.
// validate is typed with a wide parameter so callers can use concrete types like
// (v: string) => ... without TS complaining about incompatibility.
type AnyLeafDef = {
  value: unknown;
  // oxlint-disable-next-line typescript/no-explicit-any -- intentionally wide for user-defined validators
  validate?: (v: any) => string | null;
  validateOn?: ValidateOn;
};

// An array field definition: has type === 'array'.
type AnyArrayDef = {
  type: "array";
  initial?: Record<string, unknown>[];
  fields: Record<string, AnyLeafDef>;
};

type FieldValue<D extends AnyLeafDef> = D["value"];

interface FormMembers {
  readonly valid: boolean;
  readonly submitting: boolean;
  readonly submitError: unknown;
  submit(): Promise<void>;
  reset(): void;
}

// AnyFieldDef covers leaf defs, array defs, or nested group defs (recursive object).
// This is intentionally wide so the public form() overload can accept schemas with
// nested groups and array fields without TS complaining about unknown properties.
type AnyFieldDef = AnyLeafDef | AnyArrayDef | Record<string, unknown>;

export type FormInstance<F extends Record<string, AnyFieldDef>> = {
  [K in keyof F]: F[K] extends AnyLeafDef ? FormField<FieldValue<F[K]>> : unknown;
} & FormMembers & { readonly [FORM_META]: FormMeta };

/** The plain values a form submits: what its action and onSubmit receive. */
export type FormValues<F> = {
  [K in keyof F]: F[K] extends AnyLeafDef
    ? FieldValue<F[K]>
    : F[K] extends { type: "array"; fields: infer I }
      ? FormValues<I>[]
      : F[K] extends Record<string, unknown>
        ? FormValues<F[K]>
        : unknown;
};

/** `form()`'s config. */
export interface FormConfig<F extends Record<string, AnyFieldDef>, R = unknown> {
  fields: F;
  validateOn?: ValidateOn;
  onSubmit?: (values: { [K in keyof F]: unknown }) => Promise<void> | void;
  /**
   * A server function (`rpc()` in a `.server.ts` module) taking the form's values. With
   * JavaScript submit() calls it over RPC; without, `<Form of>` posts the page and the
   * server calls it (PRD-49). Given an action, submit() does not call onSubmit.
   */
  action?: (values: FormValues<F>) => Promise<R>;
  /**
   * Where a successful submit goes: a 303 without JavaScript, a navigation with it.
   * Without one, the same page afresh. A function gets the action's result and must
   * answer a path on this site.
   */
  redirect?: string | ((result: R) => string);
  /**
   * Runs in the browser after the action succeeds, before the redirect: refetch a list,
   * show a toast. Without JavaScript the 303's fresh page is the same moment.
   */
  onSuccess?: (result: R) => Promise<void> | void;
}

// What every field of one form shares: whether it is named, and the post it shows.
interface FormContext {
  readonly named: boolean;
  posted(): PostedForm | undefined;
}

const UNNAMED: FormContext = { named: false, posted: () => undefined };

// ---------------------------------------------------------------------------
// Detection helpers
// ---------------------------------------------------------------------------

function isLeafDef(def: unknown): def is AnyLeafDef {
  return typeof def === "object" && def !== null && "value" in (def as object);
}

function isArrayDef(def: unknown): def is AnyArrayDef {
  return (
    typeof def === "object" && def !== null && (def as Record<string, unknown>).type === "array"
  );
}

// ---------------------------------------------------------------------------
// Leaf field factory — extracted so it can be reused for nested groups and
// array item groups without duplicating the subscription wiring logic.
// ---------------------------------------------------------------------------

function createLeafInternal(
  def: AnyLeafDef,
  globalValidateOn: ValidateOn,
  context: FormContext = UNNAMED,
  nameOf: () => string = () => "",
): InternalField<unknown> {
  const initial = def.value;
  const effectiveValidateOn = def.validateOn ?? globalValidateOn;
  const validateFn = def.validate as ((v: unknown) => string | null) | undefined;

  const _value = state(initial);
  const _error = state<string | null>(null);
  const _touched = state(false);

  // dirty is derived: true when current value differs from the initial snapshot.
  const _dirty = compute(() => !Object.is(_value.value, initial));

  if (validateFn) {
    if (effectiveValidateOn === "change") {
      _value.subscribe((v) => {
        _error.value = validateFn(v) ?? null;
      });
    } else if (effectiveValidateOn === "blur") {
      _touched.subscribe((touched) => {
        if (touched) _error.value = validateFn(_value.value) ?? null;
      });
    } else if (effectiveValidateOn === "blur+change") {
      _touched.subscribe((touched) => {
        if (touched) _error.value = validateFn(_value.value) ?? null;
      });
      // Post-blur re-validation: check touched at call-time (plain read, not tracked).
      _value.subscribe((v) => {
        if (_touched.value) _error.value = validateFn(v) ?? null;
      });
    }
    // 'submit' mode: no subscriptions — validation only runs inside submit().
  }

  // On the server a field is a constant (PRD-117); the re-render of a no-JS post shows
  // what was posted through the request's PostedForm instead.
  const field: FormField<unknown> = {
    get value() {
      const posted = context.posted();
      if (posted !== undefined && posted.values.has(nameOf())) return posted.values.get(nameOf());
      return _value.value;
    },
    set value(v: unknown) {
      _value.value = v;
    },
    get error() {
      const posted = context.posted();
      if (posted !== undefined) return posted.errors[nameOf()] ?? null;
      return _error.value;
    },
    set error(v: string | null) {
      _error.value = v;
    },
    get touched() {
      if (context.posted() !== undefined) return true;
      return _touched.value;
    },
    set touched(v: boolean) {
      _touched.value = v;
    },
    get dirty() {
      return _dirty.value;
    },
  };
  if (context.named) {
    Object.defineProperty(field, FIELD_NAME, { get: nameOf, enumerable: false });
  }

  return { field, validate: validateFn, initialValue: initial, _value, _error, _touched };
}

// ---------------------------------------------------------------------------
// Array field support
// ---------------------------------------------------------------------------

// One array item: the raw internals map plus its public output object.
interface ItemEntry {
  group: Record<string, InternalField<unknown>>;
  output: Record<string, unknown>;
}

// Creates one ItemGroup from a fields definition + optional override values.
// Keys present in initialValues override the field's default 'value'.
function createItemGroup(
  fieldsDef: Record<string, AnyLeafDef>,
  initialValues: Record<string, unknown>,
  globalValidateOn: ValidateOn,
  context: FormContext = UNNAMED,
  prefixOf: () => string = () => "",
): Record<string, InternalField<unknown>> {
  const group: Record<string, InternalField<unknown>> = {};
  for (const key of Object.keys(fieldsDef)) {
    const def = fieldsDef[key];
    const overrideValue = key in initialValues ? initialValues[key] : def.value;
    group[key] = createLeafInternal(
      { ...def, value: overrideValue },
      globalValidateOn,
      context,
      () => `${prefixOf()}.${key}`,
    );
  }
  return group;
}

// Wraps an item group in a public output object with per-field FormField
// accessors and a reactive .valid compute over all item field errors.
function makeItemOutput(group: Record<string, InternalField<unknown>>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(group)) {
    output[key] = group[key].field;
  }

  // Each item has its own valid: true when all its sub-field errors are null.
  const _itemValid = compute(() =>
    Object.values(group).every((internal) => internal._error.value === null),
  );

  Object.defineProperty(output, "valid", {
    get() {
      return _itemValid.value;
    },
    enumerable: true,
    configurable: true,
  });

  return output;
}

// An array node manages the reactive items list and exposes the proxy placed
// on the form. It also holds a reset() so the form can restore initial state.
interface ArrayNode {
  readonly _items: ReturnType<typeof state<ItemEntry[]>>;
  readonly proxy: unknown;
  resetToInitial(): void;
  // For deep validation traversal from submit()
  getAllGroups(): Record<string, InternalField<unknown>>[];
}

function createArrayNode(
  fieldsDef: Record<string, AnyLeafDef>,
  initial: Record<string, unknown>[],
  globalValidateOn: ValidateOn,
  context: FormContext = UNNAMED,
  path = "",
): ArrayNode {
  type Items = ItemEntry[];

  // An item's name holds its current position, so a move or a remove renames it.
  function makeEntry(initValues: Record<string, unknown>): ItemEntry {
    const entry: ItemEntry = { group: {}, output: {} };
    entry.group = createItemGroup(
      fieldsDef,
      initValues,
      globalValidateOn,
      context,
      () => `${path}.${_itemsArr.indexOf(entry)}`,
    );
    entry.output = makeItemOutput(entry.group);
    return entry;
  }

  let _itemsArr: Items = initial.map(makeEntry);

  const _items = state<Items>(_itemsArr);

  function add(initialValues: Record<string, unknown> = {}): void {
    _itemsArr = [..._itemsArr, makeEntry(initialValues)];
    _items.value = _itemsArr;
  }

  function remove(index: number): void {
    _itemsArr = _itemsArr.filter((_, i) => i !== index);
    _items.value = _itemsArr;
  }

  function move(from: number, to: number): void {
    const newArr = [..._itemsArr];
    const [item] = newArr.splice(from, 1);
    newArr.splice(to, 0, item);
    _itemsArr = newArr;
    _items.value = _itemsArr;
  }

  // length: reactive count of items.
  const _length = compute(() => _items.value.length);

  // valid: true when every item's every field error is null.
  // Reads _items.value (tracks add/remove) and each field's _error (tracks validation).
  const _valid = compute(() =>
    _items.value.every((item) =>
      Object.values(item.group).every((internal) => internal._error.value === null),
    ),
  );

  // Proxy provides array-like indexed access plus array operation methods.
  const proxy = new Proxy({} as Record<string | symbol, unknown>, {
    get(_, prop: string | symbol) {
      if (prop === "add") return add;
      if (prop === "remove") return remove;
      if (prop === "move") return move;
      if (prop === "length") return _length.value;
      if (prop === "valid") return _valid.value;
      if (typeof prop === "string") {
        const index = Number(prop);
        if (Number.isInteger(index) && index >= 0) {
          return _items.value[index]?.output;
        }
      }
      return undefined;
    },
    set() {
      // Array field proxy is read-only — silently ignore direct assignments.
      return true;
    },
  });

  function resetToInitial(): void {
    _itemsArr = initial.map(makeEntry);
    _items.value = _itemsArr;
  }

  function getAllGroups(): Record<string, InternalField<unknown>>[] {
    return _items.value.map((item) => item.group);
  }

  return { _items, proxy, resetToInitial, getAllGroups };
}

// ---------------------------------------------------------------------------
// Field definition tree processor
// ---------------------------------------------------------------------------

// Processes a fields definition object recursively, producing:
//   output         — the public object mirroring the definition structure
//   leafInternals  — flat list of all leaf InternalField instances (for valid/submit/reset)
//   arrayNodes     — list of all ArrayNode instances (for valid/submit/reset)

interface ProcessedFields {
  output: Record<string, unknown>;
  leafInternals: InternalField<unknown>[];
  arrayNodes: ArrayNode[];
}

function processFieldDefs(
  fieldsDef: Record<string, unknown>,
  globalValidateOn: ValidateOn,
  context: FormContext = UNNAMED,
  prefix = "",
): ProcessedFields {
  const output: Record<string, unknown> = {};
  const leafInternals: InternalField<unknown>[] = [];
  const arrayNodes: ArrayNode[] = [];

  for (const key of Object.keys(fieldsDef)) {
    const def = fieldsDef[key];
    const path = prefix === "" ? key : `${prefix}.${key}`;

    if (isArrayDef(def)) {
      const node = createArrayNode(def.fields, def.initial ?? [], globalValidateOn, context, path);
      output[key] = node.proxy;
      arrayNodes.push(node);
    } else if (isLeafDef(def)) {
      const internal = createLeafInternal(def, globalValidateOn, context, () => path);
      output[key] = internal.field;
      leafInternals.push(internal);
    } else {
      // Nested field group — recurse into it.
      const nested = processFieldDefs(
        def as Record<string, unknown>,
        globalValidateOn,
        context,
        path,
      );
      output[key] = nested.output;
      leafInternals.push(...nested.leafInternals);
      arrayNodes.push(...nested.arrayNodes);
    }
  }

  return { output, leafInternals, arrayNodes };
}

// ---------------------------------------------------------------------------
// form() — public factory
// ---------------------------------------------------------------------------

// form<F>(config) — reactive form primitive with support for flat, nested, and
// array fields.
//
// - Flat fields: { name: { value: '', validate?, validateOn? } }
// - Nested fields: { address: { city: { value: '' }, zip: { value: '' } } }
// - Array fields: { contacts: { type: 'array', initial: [...], fields: { ... } } }
//
// Creates per-field reactive stores (value, error, touched) and a computed
// dirty flag per leaf field. The top-level valid field is a compute() over all
// leaf field errors (including nested and array items).
export function form<F extends Record<string, AnyFieldDef>, R = unknown>(
  config: FormConfig<F, R>,
): FormInstance<F> {
  const globalValidateOn: ValidateOn = config.validateOn ?? "blur+change";
  const action = config.action;

  // Only a form with an action names its fields: without one, nothing reads the names
  // and the markup stays as it was before PRD-49.
  const context: FormContext =
    action === undefined
      ? UNNAMED
      : {
          named: true,
          posted(): PostedForm | undefined {
            if (!isSSR) return undefined;
            const id = rpcIdOf(action);
            return id === undefined ? undefined : _formServerHooks().posted(id);
          },
        };

  const { output, leafInternals, arrayNodes } = processFieldDefs(
    config.fields,
    globalValidateOn,
    context,
  );

  const _submitting = state(false);
  const _submitError = state<unknown>(null);

  const actionId = rpcIdOf(action);
  if (actionId !== undefined && !isSSR) adoptPostedState(actionId, leafInternals, _submitError);

  // valid: true when every leaf error (top-level, nested, and per-array-item) is null.
  // Reads each leaf's _error state and each array node's items state so this
  // compute is automatically invalidated when any error or item list changes.
  const _valid = compute(() => {
    const leafsOk = leafInternals.every((i) => i._error.value === null);
    const arraysOk = arrayNodes.every((node) =>
      node
        .getAllGroups()
        .every((group) => Object.values(group).every((internal) => internal._error.value === null)),
    );
    return leafsOk && arraysOk;
  });

  function allInternals(): InternalField<unknown>[] {
    const all = [...leafInternals];
    for (const node of arrayNodes) {
      for (const group of node.getAllGroups()) all.push(...Object.values(group));
    }
    return all;
  }

  async function submit(): Promise<void> {
    // Guard against double submission.
    if (_submitting.value) return;

    let hasError = false;

    // Validate every leaf: top-level, nested and each array item's own fields.
    for (const internal of allInternals()) {
      if (internal.validate) {
        const error = internal.validate(internal._value.value) ?? null;
        internal._error.value = error;
        if (error !== null) hasError = true;
      }
    }

    if (hasError) return;

    const values = extractValues(output) as { [K in string]: unknown };

    _submitting.value = true;
    _submitError.value = null;

    try {
      if (action === undefined) {
        await config.onSubmit?.(values as { [K in keyof F]: unknown });
      } else {
        const result = await action(values as FormValues<F>);
        await config.onSuccess?.(result);
        // As a no-JS post's 303 does: to the redirect, or the same page afresh.
        const target = redirectTarget(config.redirect, result);
        if (target === undefined) reset();
        else if (target.startsWith("/")) navigate(target);
        else location.assign(target);
      }
    } catch (err) {
      // The action's schema refused the values: each issue lands on its field, as the
      // server's re-render of a no-JS post shows it.
      const unplaced = isValidationError(err) ? placeIssues(err.issues, fieldsByName()) : 1;
      if (unplaced > 0) _submitError.value = err;
    } finally {
      _submitting.value = false;
    }
  }

  function fieldsByName(): Map<string, InternalField<unknown>> {
    const byName = new Map<string, InternalField<unknown>>();
    for (const internal of allInternals()) {
      const name = (internal.field as { [FIELD_NAME]?: string })[FIELD_NAME];
      if (name !== undefined) byName.set(name, internal);
    }
    return byName;
  }

  function reset(): void {
    // Restore all leaf fields to their initial snapshot.
    for (const internal of leafInternals) {
      internal._value.value = internal.initialValue;
      internal._error.value = null;
      internal._touched.value = false;
    }

    // Restore all array nodes to their initial item lists.
    for (const node of arrayNodes) {
      node.resetToInitial();
    }

    _submitting.value = false;
    _submitError.value = null;
  }

  const meta: FormMeta = {
    action: action as FormMeta["action"],
    fields: config.fields,
    redirect: config.redirect as FormMeta["redirect"],
    setField(name: string, value: string): void {
      const internal = fieldsByName().get(name);
      if (internal === undefined) return;
      const initial = internal.initialValue;
      // Typed as the server decodes the same post.
      if (typeof initial === "boolean") internal._value.value = true;
      else if (typeof initial === "number")
        internal._value.value = value === "" ? null : Number(value);
      else internal._value.value = value;
    },
  };

  return {
    ...output,
    get valid() {
      const posted = context.posted();
      if (posted !== undefined) return Object.keys(posted.errors).length === 0;
      return _valid.value;
    },
    get submitting() {
      return _submitting.value;
    },
    get submitError() {
      const posted = context.posted();
      if (posted !== undefined) return posted.submitError;
      return _submitError.value;
    },
    submit,
    reset,
    [FORM_META]: meta,
  } as unknown as FormInstance<F>;
}

/** Where a successful submit goes, or undefined for the same page. Shared with the server. */
export function redirectTarget<R>(
  redirect: string | ((result: R) => string) | undefined,
  result: R,
): string | undefined {
  if (typeof redirect !== "function") return redirect;
  // Built from the action's result, which may carry what the visitor typed: this site only.
  return safeLocalPath(redirect(result));
}

// "/path?query" on this origin, or "/" for anything a browser would take elsewhere.
function safeLocalPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 32 || Object.is(code, 127) || Object.is(code, 92)) return "/";
  }
  const url = new URL(value, "http://fast.invalid");
  if (url.origin !== "http://fast.invalid" || url.pathname.startsWith("//")) return "/";
  return `${url.pathname}${url.search}`;
}

// Each issue's path below the argument index is a field name: [0, "address", "city"]
// is `address.city`. Returns how many issues named no field.
function placeIssues(
  issues: readonly ValidationIssue[],
  byName: ReadonlyMap<string, InternalField<unknown>>,
): number {
  let unplaced = 0;
  for (const issue of issues) {
    const internal = byName.get(issue.path.slice(1).join("."));
    if (internal === undefined) {
      unplaced++;
      continue;
    }
    internal._error.value = issue.message;
  }
  return unplaced;
}

// Read once per page: a later form made with the same action is a fresh form.
const adoptedPosts = new Set<string>();

// A no-JS post's re-render hydrating: the browser shows the posted values and errors, so
// the form starts from them rather than wiping them with its initial values.
function adoptPostedState(
  actionId: string,
  internals: readonly InternalField<unknown>[],
  submitError: { value: unknown },
): void {
  const key = `form:${actionId}`;
  if (adoptedPosts.has(key)) return;
  const posted = _readBootState(key) as
    | { values?: Record<string, unknown>; errors?: Record<string, string>; submitError?: string }
    | undefined;
  if (posted === undefined || posted === null || typeof posted !== "object") return;
  adoptedPosts.add(key);
  for (const internal of internals) {
    const name = (internal.field as { [FIELD_NAME]?: string })[FIELD_NAME];
    if (name === undefined) continue;
    if (posted.values !== undefined && Object.hasOwn(posted.values, name)) {
      internal._value.value = posted.values[name];
    }
    const error = posted.errors?.[name];
    if (typeof error === "string") internal._error.value = error;
    internal._touched.value = true;
  }
  if (typeof posted.submitError === "string") submitError.value = new Error(posted.submitError);
}

/** Test seam: the posted state a page carries is adopted once. */
export function _resetAdoptedPosts(): void {
  adoptedPosts.clear();
}

// Recursively extract plain values from the output object. Reading through the
// FormField getters outside any tracking scope subscribes nothing.
function extractValues(output: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(output)) {
    result[key] = extractNode(output[key]);
  }
  return result;
}

function extractNode(node: unknown): unknown {
  if (node === null || (typeof node !== "object" && typeof node !== "function")) return undefined;
  const record = node as Record<string, unknown>;
  if ("value" in record && "error" in record) return (node as FormField<unknown>).value;
  // An array field's proxy reports its items by index; it has no own keys to walk.
  if (typeof record.add === "function" && typeof record.length === "number") {
    const items: unknown[] = [];
    for (let index = 0; index < record.length; index++) {
      const item = record[String(index)] as Record<string, unknown>;
      const values: Record<string, unknown> = {};
      for (const key of Object.keys(item)) {
        if (key !== "valid") values[key] = extractNode(item[key]);
      }
      items.push(values);
    }
    return items;
  }
  return extractValues(record);
}

// bind(field) spreads bind:value={field}, which h() binds two way and which sets
// touched on input and blur. Kept one release so existing spreads keep working.
/** @deprecated Write `bind:value={field}` instead of `{...bind(field)}`. */
export function bind<T>(field: FormField<T>): BindProps<T> {
  return { "bind:value": field };
}
