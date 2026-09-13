// Carrying values across the server boundary (PRD-47).
//
// JSON is the transport and it drops things quietly. A Date arrives as a
// string, an undefined property disappears from the object, a Map arrives as
// {}. Quiet is what makes it dangerous: the call succeeds, the value is subtly
// wrong, and the bug surfaces somewhere unrelated.
//
// So this tags what JSON cannot carry, and refuses what nothing can carry
// rather than letting a function arrive as an empty object.

/** The key a tagged value carries. Chosen to be unlikely in real data. */
const TAG = "$fast";

type Tag = "undefined" | "Date" | "Map" | "Set" | "BigInt" | "Object";

interface Tagged {
  [TAG]: Tag;
  value?: unknown;
}

function refuse(what: string, path: string): never {
  const where = path === "" ? "the value" : path;
  throw new TypeError(
    `Cannot send ${what} across the server boundary (at ${where}). ` +
      `Arguments and return values must be JSON-shaped, or one of: ` +
      `undefined, Date, Map, Set, BigInt.`,
  );
}

function childPath(path: string, key: string): string {
  return path === "" ? key : `${path}.${key}`;
}

/** True for `{}` and `Object.create(null)`, false for a class instance. */
function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Converts `value` into something `JSON.stringify` carries without loss.
 *
 * `seen` is what makes a cycle an error rather than a stack overflow, and it
 * tracks the current path rather than everything visited, so the same object
 * appearing twice side by side is fine.
 */
export function encode(value: unknown, path = "", seen: Set<object> = new Set()): unknown {
  if (value === undefined) return { [TAG]: "undefined" } satisfies Tagged;
  if (value === null) return null;

  const type = typeof value;
  if (type === "function") refuse("a function", path);
  if (type === "symbol") refuse("a symbol", path);
  if (type === "bigint") {
    // As a string, because JSON has no bigint and Number loses precision above
    // 2^53, which is exactly the range these are used for.
    return { [TAG]: "BigInt", value: (value as bigint).toString() } satisfies Tagged;
  }
  if (type !== "object") return value;

  const object = value as object;
  if (seen.has(object)) refuse("a circular structure", path);
  seen.add(object);
  try {
    if (object instanceof Date) {
      return { [TAG]: "Date", value: object.toISOString() } satisfies Tagged;
    }
    if (object instanceof Map) {
      const entries = [...object].map(([k, v], i) => [
        encode(k, `${path}[${i}].key`, seen),
        encode(v, `${path}[${i}].value`, seen),
      ]);
      return { [TAG]: "Map", value: entries } satisfies Tagged;
    }
    if (object instanceof Set) {
      return {
        [TAG]: "Set",
        value: [...object].map((v, i) => encode(v, `${path}[${i}]`, seen)),
      } satisfies Tagged;
    }
    if (Array.isArray(object)) {
      return object.map((v, i) => encode(v, `${path}[${i}]`, seen));
    }
    if (!isPlainObject(object)) {
      // A class instance would survive JSON.stringify as its own enumerable
      // fields, arriving without its prototype and therefore without its
      // methods. Silently half-transmitted is worse than refused.
      const name = object.constructor?.name ?? "an unknown class";
      refuse(`an instance of ${name}`, path);
    }

    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(object)) {
      out[key] = encode(v, childPath(path, key), seen);
    }
    // An object that genuinely holds a "$fast" key would decode as a tag, so it
    // is wrapped to say "this one is data".
    return TAG in out ? ({ [TAG]: "Object", value: out } satisfies Tagged) : out;
  } finally {
    seen.delete(object);
  }
}

/** Own keys that must never be assigned from a payload someone else wrote. */
function isUnsafeKey(key: string): boolean {
  // JSON.parse creates "__proto__" as an own property without invoking the
  // setter, but assigning it onto a fresh object does invoke it, and every
  // object in the process gains whatever the payload put there.
  return key === "__proto__";
}

function isTagged(value: object): value is Tagged {
  return TAG in value && typeof (value as Tagged)[TAG] === "string";
}

/**
 * Rebuilds a value from `encode` output.
 *
 * Written to be safe against a payload nobody in this codebase produced: an
 * unknown tag is treated as ordinary data rather than as an instruction, and
 * no key from the payload is allowed to reach a prototype.
 */
export function decode(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;

  if (Array.isArray(value)) return value.map(decode);

  const object = value as Record<string, unknown>;

  if (isTagged(object)) {
    const tag = object[TAG];
    switch (tag) {
      case "undefined":
        return undefined;
      case "Date":
        return new Date(String(object.value));
      case "BigInt":
        return BigInt(String(object.value));
      case "Map":
        return new Map(
          (object.value as unknown[][]).map(
            ([k, v]) => [decode(k), decode(v)] as [unknown, unknown],
          ),
        );
      case "Set":
        return new Set((object.value as unknown[]).map(decode));
      case "Object":
        return decode(object.value);
      default:
        // Not a tag this codec wrote. Fall through and treat it as plain data,
        // because the alternative is letting a payload choose a constructor.
        break;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(object)) {
    if (isUnsafeKey(key)) continue;
    out[key] = decode(v);
  }
  return out;
}
