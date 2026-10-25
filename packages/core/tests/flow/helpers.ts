import type { StandardSchemaV1 } from "../../src/socket/standard-schema";

/** A Standard Schema that checks an object, applying `defaults` and requiring `required`. */
export function objectSchema<T extends Record<string, unknown>>(options: {
  defaults?: Partial<T>;
  required?: ReadonlyArray<keyof T & string>;
}): StandardSchemaV1<Partial<T>, T> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          return { issues: [{ message: "expected an object" }] };
        }
        const merged = { ...options.defaults, ...(value as Record<string, unknown>) };
        const missing = (options.required ?? []).filter((field) => merged[field] === undefined);
        if (missing.length > 0) {
          return { issues: missing.map((field) => ({ message: `${field} is required` })) };
        }
        return { value: merged as T };
      },
    },
  };
}

type FieldCheck = (value: unknown) => boolean;

/** A Standard Schema for an object whose fields each pass their check; defaults apply first. */
export function shape<T extends Record<string, unknown>>(
  fields: { readonly [K in keyof T]-?: FieldCheck },
  defaults: Partial<T> = {},
): StandardSchemaV1<Partial<T>, T> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(value) {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          return { issues: [{ message: "expected an object" }] };
        }
        const merged: Record<string, unknown> = { ...defaults, ...value };
        const checks = fields as Readonly<Record<string, FieldCheck>>;
        const bad = Object.keys(checks).filter((field) => !checks[field](merged[field]));
        if (bad.length > 0)
          return { issues: bad.map((field) => ({ message: `${field} is invalid` })) };
        return { value: merged as T };
      },
    },
  };
}

export const isString: FieldCheck = (value) => typeof value === "string" && value.length > 0;
export const isNumber: FieldCheck = (value) => typeof value === "number" && Number.isFinite(value);
export const isBoolean: FieldCheck = (value) => typeof value === "boolean";
export const isAny: FieldCheck = () => true;

export function optional(check: FieldCheck): FieldCheck {
  return (value) => value === undefined || check(value);
}

export function oneOf(...values: readonly string[]): FieldCheck {
  return (value) => typeof value === "string" && values.includes(value);
}
