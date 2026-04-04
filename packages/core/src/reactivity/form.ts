import { compute } from "./compute";
import { state } from "./state";

export type ValidateOn = "blur" | "change" | "submit" | "blur+change";

export interface FormField<T> {
  value: T;
  error: string | null;
  touched: boolean;
  readonly dirty: boolean;
}

export interface BindProps<T> {
  value: T;
  onValueChange: (v: T) => void;
  onBlur: () => void;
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyLeafDef = {
  value: unknown;
  // biome-ignore lint/suspicious/noExplicitAny: intentionally wide for user-defined validators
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

interface FormMeta {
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
} & FormMeta;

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

function createLeafInternal(def: AnyLeafDef, globalValidateOn: ValidateOn): InternalField<unknown> {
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

  const field: FormField<unknown> = {
    get value() {
      return _value.value;
    },
    set value(v: unknown) {
      _value.value = v;
    },
    get error() {
      return _error.value;
    },
    set error(v: string | null) {
      _error.value = v;
    },
    get touched() {
      return _touched.value;
    },
    set touched(v: boolean) {
      _touched.value = v;
    },
    get dirty() {
      return _dirty.value;
    },
  };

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
): Record<string, InternalField<unknown>> {
  const group: Record<string, InternalField<unknown>> = {};
  for (const key of Object.keys(fieldsDef)) {
    const def = fieldsDef[key];
    const overrideValue = key in initialValues ? initialValues[key] : def.value;
    group[key] = createLeafInternal({ ...def, value: overrideValue }, globalValidateOn);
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
): ArrayNode {
  type Items = ItemEntry[];

  let _itemsArr: Items = initial.map((initValues) => {
    const group = createItemGroup(fieldsDef, initValues, globalValidateOn);
    const output = makeItemOutput(group);
    return { group, output };
  });

  const _items = state<Items>(_itemsArr);

  function add(initialValues: Record<string, unknown> = {}): void {
    const group = createItemGroup(fieldsDef, initialValues, globalValidateOn);
    const output = makeItemOutput(group);
    _itemsArr = [..._itemsArr, { group, output }];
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
    _itemsArr = initial.map((initValues) => {
      const group = createItemGroup(fieldsDef, initValues, globalValidateOn);
      const output = makeItemOutput(group);
      return { group, output };
    });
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
): ProcessedFields {
  const output: Record<string, unknown> = {};
  const leafInternals: InternalField<unknown>[] = [];
  const arrayNodes: ArrayNode[] = [];

  for (const key of Object.keys(fieldsDef)) {
    const def = fieldsDef[key];

    if (isArrayDef(def)) {
      const node = createArrayNode(def.fields, def.initial ?? [], globalValidateOn);
      output[key] = node.proxy;
      arrayNodes.push(node);
    } else if (isLeafDef(def)) {
      const internal = createLeafInternal(def, globalValidateOn);
      output[key] = internal.field;
      leafInternals.push(internal);
    } else {
      // Nested field group — recurse into it.
      const nested = processFieldDefs(def as Record<string, unknown>, globalValidateOn);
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
export function form<F extends Record<string, AnyFieldDef>>(config: {
  fields: F;
  validateOn?: ValidateOn;
  onSubmit?: (values: { [K in keyof F]: unknown }) => Promise<void> | void;
}): FormInstance<F> {
  const globalValidateOn: ValidateOn = config.validateOn ?? "blur+change";

  const { output, leafInternals, arrayNodes } = processFieldDefs(config.fields, globalValidateOn);

  const _submitting = state(false);
  const _submitError = state<unknown>(null);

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

  async function submit(): Promise<void> {
    // Guard against double submission.
    if (_submitting.value) return;

    let hasError = false;

    // Validate all leaf internals: top-level and nested.
    for (const internal of leafInternals) {
      if (internal.validate) {
        const error = internal.validate(internal._value.value) ?? null;
        internal._error.value = error;
        if (error !== null) hasError = true;
      }
    }

    // Validate all array item internals — each item's field group is independent.
    for (const node of arrayNodes) {
      for (const group of node.getAllGroups()) {
        for (const internal of Object.values(group)) {
          if (internal.validate) {
            const error = internal.validate(internal._value.value) ?? null;
            internal._error.value = error;
            if (error !== null) hasError = true;
          }
        }
      }
    }

    if (hasError) return;

    // Extract plain values from all leaf fields and pass to onSubmit.
    // For nested/array forms, values are the raw output structure with .value reads.
    const values = extractValues(output) as { [K in string]: unknown };

    _submitting.value = true;
    _submitError.value = null;

    try {
      await config.onSubmit?.(values as { [K in keyof F]: unknown });
    } catch (err) {
      _submitError.value = err;
    } finally {
      _submitting.value = false;
    }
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

  return {
    ...output,
    get valid() {
      return _valid.value;
    },
    get submitting() {
      return _submitting.value;
    },
    get submitError() {
      return _submitError.value;
    },
    submit,
    reset,
  } as unknown as FormInstance<F>;
}

// Recursively extract plain values from the output object.
// FormField accessors are proxied getters — reading .value triggers reactive tracking,
// which we intentionally avoid here by reading the underlying raw value through
// the getter (no withTracking context active during submit).
function extractValues(output: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(output)) {
    const node = output[key];
    if (
      node !== null &&
      typeof node === "object" &&
      "value" in (node as object) &&
      "error" in (node as object)
    ) {
      // Leaf FormField
      result[key] = (node as FormField<unknown>).value;
    } else if (typeof node === "object" && node !== null) {
      // Nested group or array proxy — skip array proxies for submit values;
      // nested groups are extracted recursively.
      result[key] = extractValues(node as Record<string, unknown>);
    }
  }
  return result;
}

// bind(field) — runtime equivalent of the bind={field} compiler directive.
//
// Returns the props that the JSX compiler emits when it sees bind={field}:
//   value — current field value
//   onValueChange — sets field.value and marks field as touched
//   onBlur — marks field as touched (triggers blur-based validation)
export function bind<T>(field: FormField<T>): BindProps<T> {
  return {
    value: field.value,
    onValueChange(v: T): void {
      field.value = v;
      field.touched = true;
    },
    onBlur(): void {
      field.touched = true;
    },
  };
}
