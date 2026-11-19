/**
 * A prop's current value. The compiler passes an expression prop such as
 * `fromCode={data.from?.code ?? ""}` as a compute(), whatever the prop's declared type
 * (docs/gaps.md), so a component that builds strings from props reads them through this.
 */
export function read<T>(value: T | { readonly value: T }): T {
  return typeof value === "object" && value !== null && "value" in value
    ? (value as { value: T }).value
    : (value as T);
}
