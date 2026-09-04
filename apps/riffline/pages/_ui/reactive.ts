/**
 * Reading props that the compiler made reactive.
 *
 * Every non-literal JSX attribute is compiled to `compute(() => expr)`, so a
 * component receives `{ value, subscribe }` rather than the value the call site
 * appears to pass. `For` and `Show` unwrap this internally, but the helpers that
 * do it (`isReactive`, `readValue`) are private to @fast/core, so a component
 * outside the framework has to bring its own.
 *
 * Read inside a `compute()` to stay live; read directly for a one-time value
 * such as a URL to fetch.
 */
export interface Reactive<T> {
  readonly value: T;
  subscribe(cb: (value: T) => void): () => void;
}

export type MaybeReactive<T> = Reactive<T> | T;

export function isReactive<T>(value: unknown): value is Reactive<T> {
  return (
    value !== null &&
    typeof value === "object" &&
    "value" in value &&
    // The subscribe check is what separates a signal from a plain object that
    // happens to have a `value` key, such as a form field payload.
    typeof (value as Record<string, unknown>).subscribe === "function"
  );
}

export function read<T>(value: MaybeReactive<T>): T {
  return isReactive<T>(value) ? value.value : value;
}

/** `read` with a fallback for a prop that may be absent as well as reactive. */
export function readOr<T>(value: MaybeReactive<T | undefined> | undefined, fallback: T): T {
  const resolved = value === undefined ? undefined : read(value);
  return resolved === undefined ? fallback : resolved;
}
