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
