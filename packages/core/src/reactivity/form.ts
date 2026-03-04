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

type AnyFieldDef = {
  value: unknown;
  validate?: (v: never) => string | null;
  validateOn?: ValidateOn;
};

type FieldValue<D extends AnyFieldDef> = D["value"];

interface FormMeta {
  readonly valid: boolean;
  readonly submitting: boolean;
  readonly submitError: unknown;
  submit(): Promise<void>;
  reset(): void;
}

export type FormInstance<F extends Record<string, AnyFieldDef>> = {
  [K in keyof F]: FormField<FieldValue<F[K]>>;
} & FormMeta;

// form<F>(config) — reactive form primitive.
//
// Creates per-field reactive stores (value, error, touched) and a computed
// dirty flag per field. The valid field is a compute() over all field errors.
// Validation is wired up via subscribe() based on the validateOn mode.
export function form<F extends Record<string, AnyFieldDef>>(config: {
  fields: F;
  validateOn?: ValidateOn;
  onSubmit?: (values: { [K in keyof F]: FieldValue<F[K]> }) => Promise<void> | void;
}): FormInstance<F> {
  const globalValidateOn: ValidateOn = config.validateOn ?? "blur+change";

  // Build internal field state containers keyed by field name.
  const internals: Record<string, InternalField<unknown>> = {};

  for (const key of Object.keys(config.fields)) {
    const def = config.fields[key];
    const initial = def.value;
    const effectiveValidateOn = def.validateOn ?? globalValidateOn;
    const validateFn = def.validate as ((v: unknown) => string | null) | undefined;

    const _value = state(initial);
    const _error = state<string | null>(null);
    const _touched = state(false);

    // dirty is derived: true when current value differs from the initial snapshot.
    // Object.is handles NaN and -0 correctly — preferred over !== for same-value equality.
    const _dirty = compute(() => !Object.is(_value.value, initial));

    // Wire up automatic validation based on validateOn mode.
    // Subscriptions are stable references — they are registered once and stay active.
    if (validateFn) {
      if (effectiveValidateOn === "change") {
        _value.subscribe((v) => {
          _error.value = validateFn(v) ?? null;
        });
      } else if (effectiveValidateOn === "blur") {
        // Only validate when touched transitions false → true (first blur event).
        _touched.subscribe((touched) => {
          if (touched) _error.value = validateFn(_value.value) ?? null;
        });
      } else if (effectiveValidateOn === "blur+change") {
        // Validate on first blur, then re-validate on every subsequent change.
        _touched.subscribe((touched) => {
          if (touched) _error.value = validateFn(_value.value) ?? null;
        });
        // Check touched at call-time (plain read, not tracked) to gate post-blur re-validation.
        _value.subscribe((v) => {
          if (_touched.value) _error.value = validateFn(v) ?? null;
        });
      }
      // 'submit' mode: no subscriptions — validation only runs inside submit().
    }

    // The public field object exposes getters/setters that proxy to underlying states,
    // ensuring reactive reads work inside compute() / withTracking() contexts.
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

    internals[key] = {
      field,
      validate: validateFn,
      initialValue: initial,
      _value,
      _error,
      _touched,
    };
  }

  const _submitting = state(false);
  const _submitError = state<unknown>(null);

  // valid is a compute() over all field errors — true when every error is null.
  // Reads each field's .error getter which proxies to the field's _error state,
  // so valid is automatically invalidated whenever any field's error changes.
  const _valid = compute(() => {
    return Object.values(internals).every((internal) => internal.field.error === null);
  });

  async function submit(): Promise<void> {
    // Guard against double submission — a second call while in-flight is a no-op.
    if (_submitting.value) return;

    // Run all validators synchronously. Abort if any field fails.
    let hasError = false;
    for (const key of Object.keys(internals)) {
      const internal = internals[key];
      if (internal.validate) {
        const error = internal.validate(internal._value.value) ?? null;
        internal._error.value = error;
        if (error !== null) hasError = true;
      }
    }

    if (hasError) return;

    // Extract clean plain values — onSubmit receives { fieldName: value }, not store objects.
    const values = Object.fromEntries(
      Object.entries(internals).map(([k, internal]) => [k, internal._value.value]),
    ) as { [K in keyof F]: FieldValue<F[K]> };

    _submitting.value = true;
    _submitError.value = null;

    try {
      await config.onSubmit?.(values);
    } catch (err) {
      _submitError.value = err;
    } finally {
      _submitting.value = false;
    }
  }

  function reset(): void {
    for (const key of Object.keys(internals)) {
      const internal = internals[key];
      // Restore each field to its initial snapshot. dirty recomputes automatically.
      internal._value.value = internal.initialValue;
      internal._error.value = null;
      internal._touched.value = false;
    }
    _submitting.value = false;
    _submitError.value = null;
  }

  // Build the result object: field objects keyed by field name + form-level meta.
  // Field objects are assigned by reference so their getters/setters are preserved.
  const fieldMap: Record<string, FormField<unknown>> = {};
  for (const key of Object.keys(internals)) {
    fieldMap[key] = internals[key].field;
  }

  return {
    ...fieldMap,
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
