// Reduces a value to the fields a JSON Schema declares (PRD-145 FR2). The schema comes
// from the validator's Standard JSON Schema (`~standard.jsonSchema`), so the picker
// knows no library. One pass over the value: each node is visited once, against the
// schemas that apply to it, so the cost is linear in the response.

import type { StandardSchemaV1 } from "../socket/standard-schema";

/** A JSON Schema node: an object of keywords, or `true` / `false`. */
export type JsonSchema = boolean | { readonly [keyword: string]: unknown };

type SchemaObject = { readonly [keyword: string]: unknown };

/**
 * `trusted`: the value is the validator's output, so a field the schema cannot describe
 * (`{}`, a transform, a Date) keeps its value. Untrusted: the value failed the schema,
 * so such a field holding data fails closed with an `UndescribedFieldError`.
 */
export interface PickOptions {
  readonly trusted: boolean;
}

export interface UndescribedFieldError extends Error {
  readonly name: "UndescribedFieldError";
  readonly path: ReadonlyArray<string | number>;
}

export function isUndescribedField(value: unknown): value is UndescribedFieldError {
  return value instanceof Error && Object.is(value.name, "UndescribedFieldError");
}

function undescribed(path: ReadonlyArray<string | number>, why: string): UndescribedFieldError {
  const where = path.length === 0 ? "the response" : `field ${path.join(".")}`;
  const failure = new Error(`${where} ${why}`);
  failure.name = "UndescribedFieldError";
  return Object.assign(failure, { path: [...path] }) as UndescribedFieldError;
}

// What a node becomes when nothing may be kept: a key is left out, an item is null.
const OMIT: unique symbol = Symbol("omit");

const OBJECT_KEYWORDS = ["properties", "patternProperties", "additionalProperties"];
const ARRAY_KEYWORDS = ["items", "prefixItems", "additionalItems"];
// Keywords that say what a value is; a node with none of them describes anything.
const SHAPE_KEYWORDS = [
  "type",
  "const",
  "enum",
  "propertyNames",
  ...OBJECT_KEYWORDS,
  ...ARRAY_KEYWORDS,
];
const BRANCH_KEYWORDS = ["anyOf", "oneOf", "allOf", "then", "else"];

function isSchemaObject(schema: unknown): schema is SchemaObject {
  return typeof schema === "object" && schema !== null && !Array.isArray(schema);
}

function hasAny(schema: SchemaObject, keywords: readonly string[]): boolean {
  return keywords.some((keyword) => Object.hasOwn(schema, keyword));
}

function admitsType(schema: SchemaObject, kind: "object" | "array"): boolean {
  const declared = schema.type;
  if (typeof declared === "string") return declared === kind;
  if (Array.isArray(declared)) return declared.includes(kind);
  return false;
}

/** A node with no shape: anything at all, so no field it holds can be told apart. */
function describesAnything(schema: JsonSchema): boolean {
  if (schema === true) return true;
  return isSchemaObject(schema) && !hasAny(schema, SHAPE_KEYWORDS);
}

function decodePointerSegment(segment: string): string {
  return decodeURIComponent(segment).replace(/~1/g, "/").replace(/~0/g, "~");
}

/** The node a local `$ref` points at, or undefined for one this picker cannot follow. */
function resolveRef(root: JsonSchema, ref: string): JsonSchema | undefined {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return undefined;
  let node: unknown = root;
  for (const segment of ref.slice(2).split("/")) {
    if (!isSchemaObject(node)) return undefined;
    const key = decodePointerSegment(segment);
    if (!Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return typeof node === "boolean" || isSchemaObject(node) ? node : undefined;
}

interface Picker {
  readonly root: JsonSchema;
  readonly trusted: boolean;
  readonly expanded: Map<JsonSchema, readonly JsonSchema[]>;
}

/**
 * The plain nodes a schema stands for: `$ref`s followed, `anyOf`, `oneOf` and `allOf`
 * spread out. Each node's fields count, so a union keeps every field any branch names.
 * An unresolvable `$ref` stands for anything: it describes no field.
 */
function expand(picker: Picker, schema: JsonSchema, chain: Set<JsonSchema>): JsonSchema[] {
  if (!isSchemaObject(schema)) return [schema];
  // A $ref cycle with no shape on the way contributes nothing.
  if (chain.has(schema)) return [];
  const cached = picker.expanded.get(schema);
  if (cached !== undefined) return [...cached];

  chain.add(schema);
  const nodes: JsonSchema[] = [];
  if (hasAny(schema, SHAPE_KEYWORDS)) nodes.push(schema);
  if (typeof schema.$ref === "string") {
    const target = resolveRef(picker.root, schema.$ref);
    nodes.push(...(target === undefined ? [true] : expand(picker, target, chain)));
  }
  for (const keyword of BRANCH_KEYWORDS) {
    const branches = schema[keyword];
    const list = Array.isArray(branches) ? branches : branches === undefined ? [] : [branches];
    for (const branch of list) {
      if (typeof branch === "boolean" || isSchemaObject(branch)) {
        nodes.push(...expand(picker, branch, chain));
      }
    }
  }
  const branched = typeof schema.$ref === "string" || hasAny(schema, BRANCH_KEYWORDS);
  if (!branched && nodes.length === 0) nodes.push(schema);
  chain.delete(schema);
  // Only a whole expansion is cached: one made inside a cycle left the cycle's start out.
  if (chain.size === 0) picker.expanded.set(schema, nodes);
  return nodes;
}

function keyAllowed(schema: SchemaObject, key: string): boolean {
  const names = schema.propertyNames;
  if (!isSchemaObject(names)) return names !== false;
  if (Object.hasOwn(names, "const") && !Object.is(names.const, key)) return false;
  if (Array.isArray(names.enum) && !names.enum.includes(key)) return false;
  if (typeof names.pattern === "string" && !new RegExp(names.pattern, "u").test(key)) return false;
  return true;
}

/** The schemas one object node gives `key`: a property, a matching pattern, or the rest. */
function propertySchemas(schema: SchemaObject, key: string): JsonSchema[] {
  if (!keyAllowed(schema, key)) return [];
  const properties = schema.properties;
  if (isSchemaObject(properties) && Object.hasOwn(properties, key)) {
    return [properties[key] as JsonSchema];
  }
  const found: JsonSchema[] = [];
  const patterns = schema.patternProperties;
  if (isSchemaObject(patterns)) {
    for (const [pattern, sub] of Object.entries(patterns)) {
      if (new RegExp(pattern, "u").test(key)) found.push(sub as JsonSchema);
    }
  }
  if (found.length > 0) return found;
  const rest = schema.additionalProperties;
  // An absent additionalProperties means "allowed" to JSON Schema, but the schema
  // declared nothing about the key, so it is not kept: ArkType leaves it absent.
  if (rest === undefined || rest === false) return [];
  return [rest as JsonSchema];
}

/** The schemas one array node gives position `index`, in either draft's spelling. */
function itemSchemas(schema: SchemaObject, index: number): JsonSchema[] {
  const positional = Array.isArray(schema.prefixItems)
    ? schema.prefixItems
    : Array.isArray(schema.items)
      ? schema.items
      : undefined;
  if (positional !== undefined && index < positional.length) {
    return [positional[index] as JsonSchema];
  }
  const rest = positional === undefined ? schema.items : (schema.additionalItems ?? schema.items);
  if (rest === undefined || rest === false || Array.isArray(rest)) return [];
  return [rest as JsonSchema];
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  return typeof toJSON === "function" ? (toJSON as () => unknown).call(value) : value;
}

function assign(target: Record<string, unknown>, key: string, value: unknown): void {
  // A "__proto__" key from JSON.parse is data; a plain assignment would swap the prototype.
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
}

function pickNode(
  picker: Picker,
  schemas: readonly JsonSchema[],
  raw: unknown,
  path: Array<string | number>,
): unknown {
  const value = jsonValue(raw);
  const nodes = schemas
    .flatMap((schema) => expand(picker, schema, new Set()))
    .filter((node) => node !== false);
  if (nodes.some(describesAnything)) {
    if (picker.trusted) return raw;
    // A primitive under a node with no shape is still raw data: a transform's input.
    throw undescribed(path, "has no shape the response schema describes, so it is not sent");
  }
  if (nodes.length === 0) return OMIT;
  if (typeof value !== "object" || value === null) return value;

  const kind = Array.isArray(value) ? "array" : "object";
  const keywords = kind === "array" ? ARRAY_KEYWORDS : OBJECT_KEYWORDS;
  const containers = nodes.filter(
    (node): node is SchemaObject =>
      isSchemaObject(node) && (hasAny(node, keywords) || admitsType(node, kind)),
  );
  if (containers.length === 0) return picker.trusted ? raw : OMIT;
  if (containers.some((node) => !hasAny(node, keywords))) {
    // { type: "object" } with no fields named: any object at all.
    if (picker.trusted) return raw;
    throw undescribed(path, `is an ${kind} whose fields the response schema does not name`);
  }

  if (Array.isArray(value)) {
    const items: unknown[] = [];
    value.forEach((item, index) => {
      const subs = containers.flatMap((node) => itemSchemas(node, index));
      if (subs.length === 0) return;
      path.push(index);
      const picked = pickNode(picker, subs, item, path);
      path.pop();
      items.push(picked === OMIT ? null : picked);
    });
    return items;
  }

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const subs = containers.flatMap((node) => propertySchemas(node, key));
    if (subs.length === 0) continue;
    path.push(key);
    const picked = pickNode(picker, subs, (value as Record<string, unknown>)[key], path);
    path.pop();
    if (picked !== OMIT) assign(out, key, picked);
  }
  return out;
}

/**
 * `value` reduced to the fields `schema` declares, recursively through objects, arrays,
 * tuples, records, unions and local `$ref`s. Untrusted, a field the schema cannot
 * describe throws an `UndescribedFieldError` rather than be sent.
 */
export function pickDeclared(schema: JsonSchema, value: unknown, options: PickOptions): unknown {
  const picker: Picker = { root: schema, trusted: options.trusted, expanded: new Map() };
  const picked = pickNode(picker, [schema], value, []);
  if (picked === OMIT) {
    throw undescribed([], "does not have the shape its schema declares, so it is not sent");
  }
  return picked;
}

type JsonSchemaSource = {
  readonly output: (options: {
    target: string;
    libraryOptions?: Record<string, unknown>;
  }) => unknown;
};

// Zod throws on a transform or a Date unless asked to write `{}`; the picker treats
// `{}` as a field it cannot describe, which is what the PRD asks of a transform.
const LIBRARY_OPTIONS: Readonly<Record<string, Record<string, unknown>>> = {
  zod: { unrepresentable: "any" },
};

const described = new WeakMap<object, JsonSchema | null>();

function describe(schema: StandardSchemaV1): JsonSchema | null {
  const standard = schema["~standard"] as StandardSchemaV1["~standard"] & {
    readonly jsonSchema?: JsonSchemaSource;
  };
  const source = standard.jsonSchema;
  if (typeof source?.output !== "function") return null;
  try {
    const libraryOptions = LIBRARY_OPTIONS[standard.vendor];
    const out = source.output({
      target: "draft-2020-12",
      ...(libraryOptions === undefined ? {} : { libraryOptions }),
    });
    return typeof out === "boolean" || isSchemaObject(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * The JSON Schema of what `schema` outputs, read once from its Standard JSON Schema, or
 * undefined when the library cannot describe it (Valibot 1.5 has none).
 */
export function jsonSchemaOf(schema: StandardSchemaV1): JsonSchema | undefined {
  let out = described.get(schema);
  if (out === undefined) {
    out = describe(schema);
    described.set(schema, out);
  }
  return out ?? undefined;
}
