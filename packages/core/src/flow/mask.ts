// Secret event input in history (PRD-149 FR7). The handler gets the real input; only
// the copy saved with the event is masked, so history, Studio and `flow.get()` never
// hold a password or a one-time code.

export const MASKED = "[masked]";

/** Field names masked in every flow, compared without case. */
export const DEFAULT_SECRET_FIELDS: readonly string[] = ["password", "code", "otp", "token"];

/** The lower-cased field names an event masks: the defaults plus the flow's and its own. */
export function secretFields(...lists: readonly (readonly string[])[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const list of [DEFAULT_SECRET_FIELDS, ...lists]) {
    for (const name of list) names.add(name.toLowerCase());
  }
  return names;
}

const DEFAULT_SET = secretFields();

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A copy of `value` with every field named in `fields` replaced, at any depth. */
export function maskSecrets(
  value: unknown,
  fields: ReadonlySet<string> = DEFAULT_SET,
  seen: Set<object> = new Set(),
): unknown {
  // A cycle is left in place for the store's JSON encoding to refuse, as it did before masking.
  if (typeof value !== "object" || value === null || seen.has(value)) return value;
  // Dates and other class instances are stored as JSON makes them; there are no fields to mask.
  if (!Array.isArray(value) && !isPlainObject(value)) return value;
  seen.add(value);
  let masked: unknown;
  if (Array.isArray(value)) {
    masked = value.map((item: unknown) => maskSecrets(item, fields, seen));
  } else {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      // defineProperty keeps an own "__proto__" key (JSON.parse makes one) as data, not the prototype.
      Object.defineProperty(copy, key, {
        value: fields.has(key.toLowerCase()) ? MASKED : maskSecrets(item, fields, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    masked = copy;
  }
  seen.delete(value);
  return masked;
}
