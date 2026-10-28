// The Standard Schema interface (https://standardschema.dev), declared locally so
// any conforming library (Zod, Valibot, ArkType) works without a dependency. The one
// validation path for sockets, flows, route() and rpc(schema, fn) (PRD-145).

import type { ValidationIssue } from "../validation/error";

export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}

/** The output type a Standard Schema declares. */
export type StandardOutput<S extends StandardSchemaV1> = NonNullable<
  S["~standard"]["types"]
>["output"];

/** The input type a Standard Schema declares. */
export type StandardInput<S extends StandardSchemaV1> = NonNullable<
  S["~standard"]["types"]
>["input"];

export type StandardCheck<Output> =
  | { ok: true; value: Output }
  | { ok: false; issues: ValidationIssue[] };

function plainPath(
  prefix: ReadonlyArray<string | number>,
  path: StandardIssue["path"],
): Array<string | number> {
  const out = [...prefix];
  for (const segment of path ?? []) {
    // Valibot hands { key } segments; the others hand the key itself.
    const key = typeof segment === "object" && segment !== null ? segment.key : segment;
    out.push(typeof key === "symbol" ? key.toString() : key);
  }
  return out;
}

/**
 * Runs `schema` on `value` and answers its output, or its issues with plain paths
 * (keys and indexes) behind `prefix`, such as `["body"]` for a request body.
 */
export async function checkStandard<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
  prefix: ReadonlyArray<string | number> = [],
): Promise<StandardCheck<Output>> {
  const result = await schema["~standard"].validate(value);
  if (result.issues === undefined) return { ok: true, value: result.value };
  return {
    ok: false,
    issues: result.issues.map((issue) => ({
      path: plainPath(prefix, issue.path),
      message: issue.message,
    })),
  };
}

export async function validateStandard<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
): Promise<{ ok: true; value: Output } | { ok: false; issues: string[] }> {
  const result = await checkStandard(schema, value);
  if (!result.ok) return { ok: false, issues: result.issues.map((issue) => issue.message) };
  return result;
}
