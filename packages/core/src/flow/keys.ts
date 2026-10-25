import { flowError } from "./errors";
import { isRunId } from "./ids";
import type { CompiledFlow } from "./types";

export type ResolvedRef =
  | { readonly kind: "id"; readonly id: string }
  | { readonly kind: "key"; readonly key: string };

function keyShape(flow: CompiledFlow): string {
  return typeof flow.per === "function" ? "what its per function reads" : `{ ${flow.per}: string }`;
}

/** The stored key for a per key object: the visitor id, the user id, or the per function's result. */
export function resolveKey(flow: CompiledFlow, ref: unknown): string {
  if (typeof flow.per === "function") {
    if (typeof ref !== "object" || ref === null) {
      throw flowError("FLOW_KEY", flow.name, `flow "${flow.name}": a key must be an object`);
    }
    const key = (flow.per as (input: unknown) => unknown)(ref);
    if (typeof key !== "string" || key.length === 0) {
      throw flowError(
        "FLOW_KEY",
        flow.name,
        `flow "${flow.name}": per returned ${JSON.stringify(key) ?? "undefined"}; it must return a non-empty string`,
      );
    }
    return key;
  }
  const field = flow.per;
  const value = typeof ref === "object" && ref !== null ? Reflect.get(ref, field) : undefined;
  if (typeof value !== "string" || value.length === 0) {
    throw flowError(
      "FLOW_KEY",
      flow.name,
      `flow "${flow.name}": per is "${field}", so a key is ${keyShape(flow)}`,
    );
  }
  return value;
}

/**
 * `{ id }` holding a run id addresses the run directly; anything else is a per key.
 * The run id check keeps a per function keyed on its own `id` field working.
 */
export function resolveRunRef(flow: CompiledFlow, ref: unknown): ResolvedRef {
  if (typeof ref === "object" && ref !== null) {
    const keys = Object.keys(ref);
    const id: unknown = Reflect.get(ref, "id");
    if (keys.length === 1 && Object.is(keys[0], "id") && isRunId(id)) return { kind: "id", id };
  }
  return { kind: "key", key: resolveKey(flow, ref) };
}

/**
 * `start()`'s key: the explicit one, else a per function reads the input, else a
 * `userKey` flow reads that field of the run's checked data.
 */
export function resolveStartKey(
  flow: CompiledFlow,
  input: unknown,
  key: unknown,
  data: Readonly<Record<string, unknown>>,
): string {
  if (key !== undefined) return resolveKey(flow, key);
  if (typeof flow.per === "function") return resolveKey(flow, input ?? {});
  if (flow.userKey === null) return resolveKey(flow, undefined);
  const user: unknown = data[flow.userKey];
  if (typeof user !== "string" || user.length === 0) {
    throw flowError(
      "FLOW_KEY",
      flow.name,
      `flow "${flow.name}": userKey is "${flow.userKey}", so start() needs data.${flow.userKey} as a non-empty string`,
    );
  }
  return user;
}
