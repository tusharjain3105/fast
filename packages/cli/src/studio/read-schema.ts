// The app's data model as db/index.ts declares it: `table("name", { col: column.text()... })`,
// read from the source with oxc. Nothing of the app runs, so no database file is opened and an
// app with a broken env still answers.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseSync } from "../../../compiler/src/oxc";
import { compareMigrations } from "../db";

export const DB_MODULE = "db/index.ts";

export interface SchemaReference {
  table: string;
  column: string;
  onDelete?: string;
  onUpdate?: string;
}

export interface SchemaField {
  name: string;
  /** The column builder: integer, text, real, blob, uuid, boolean, timestamp, json or enum. */
  type: string;
  primaryKey: boolean;
  autoIncrement: boolean;
  /** NOT NULL as SQLite gets it: a primary key of the new kinds is never null. */
  notNull: boolean;
  unique: boolean;
  /** A literal `.default(...)`. */
  default?: string | number | boolean | null;
  /** The expression of `.default(sql\`...\`)`. */
  defaultSql?: string;
  defaultNow?: true;
  /** A uuid column SQLite fills with a generated v4 uuid. */
  defaultUuid?: true;
  onUpdateNow?: true;
  /** An enum's allowed values. */
  values?: string[];
  /** The type argument of `column.json<T>()`, as written. */
  jsonType?: string;
  references?: SchemaReference;
  /** Each `.check(sql\`...\`)` expression. */
  checks?: string[];
}

export interface SchemaEntity {
  /** The key in createDb's schema object; the table name when the call stands alone. */
  name: string;
  table: string;
  fields: SchemaField[];
}

/** A table bound to a top-level const, which another table's `.references()` can name. */
export interface SchemaDeclaration {
  binding: string;
  table: string;
  /** Where its top-level statement starts. */
  start: number;
}

/** Byte offsets in db/index.ts that create_entity edits at. */
export interface SchemaSource {
  entities: SchemaEntity[];
  /** The end of the `schema: { ... }` object, before its closing brace; null when there is none. */
  schemaObjectEnd: number | null;
  /** True when that object holds at least one property. */
  schemaHasEntries: boolean;
  /** Every key of that object, a table the reader understands or not. */
  schemaKeys: string[];
  /** The end of its last property, before any comma or comment; null when it is empty. */
  lastEntryEnd: number | null;
  declarations: SchemaDeclaration[];
  /** The start of the top-level statement holding the schema object; null when there is none. */
  createDbStatementStart: number | null;
  /** Every name the module declares or imports at the top level. */
  topLevelNames: string[];
}

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === "object" && typeof (value as Node).type === "string";
}

function children(node: Node): Node[] {
  const found: Node[] = [];
  for (const value of Object.values(node)) {
    if (isNode(value)) found.push(value);
    else if (Array.isArray(value)) for (const item of value) if (isNode(item)) found.push(item);
  }
  return found;
}

function keyName(node: unknown): string | null {
  if (!isNode(node)) return null;
  if (node.type === "Identifier") return node.name as string;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
}

// `x as const`, `x satisfies T` and `(x)` hold the same value as `x`.
function unwrap(node: unknown): unknown {
  let current = node;
  while (
    isNode(current) &&
    (current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "ParenthesizedExpression")
  ) {
    current = current.expression;
  }
  return current;
}

function literal(node: unknown): string | number | boolean | null | undefined {
  const value = unwrap(node);
  if (!isNode(value) || value.type !== "Literal") return undefined;
  const given = value.value;
  if (
    typeof given === "string" ||
    typeof given === "number" ||
    typeof given === "boolean" ||
    given === null
  ) {
    return given;
  }
  return undefined;
}

function stringArray(node: unknown): string[] | null {
  const value = unwrap(node);
  if (!isNode(value) || value.type !== "ArrayExpression") return null;
  const items: string[] = [];
  for (const element of (value.elements as unknown[]) ?? []) {
    const item = literal(element);
    if (typeof item !== "string") return null;
    items.push(item);
  }
  return items;
}

/** What the module binds at the top level, so a column can name a const array or table. */
interface Scope {
  source: string;
  arrays: Map<string, string[]>;
  tables: Map<string, string>;
}

// The SQL of an sql`...` fragment as written, interpolations included.
function sqlText(node: unknown, scope: Scope): string | undefined {
  const value = unwrap(node);
  if (!isNode(value) || value.type !== "TaggedTemplateExpression") return undefined;
  if (!isNode(value.tag) || value.tag.type !== "Identifier" || value.tag.name !== "sql") {
    return undefined;
  }
  const quasi = value.quasi as Node;
  return scope.source.slice(quasi.start + 1, quasi.end - 1);
}

function readReference(args: unknown[], scope: Scope): SchemaReference | null {
  const target = unwrap(args[0]);
  if (!isNode(target) || target.type !== "MemberExpression") return null;
  const owner = unwrap(target.object);
  const column = keyName(target.property);
  if (!isNode(owner) || owner.type !== "Identifier" || column === null) return null;
  const binding = owner.name as string;
  const reference: SchemaReference = { table: scope.tables.get(binding) ?? binding, column };
  const options = unwrap(args[1]);
  if (isNode(options) && options.type === "ObjectExpression") {
    for (const property of (options.properties as unknown[]) ?? []) {
      if (!isNode(property) || property.type !== "Property") continue;
      const name = keyName(property.key);
      const action = literal(property.value);
      if (typeof action !== "string") continue;
      if (name === "onDelete") reference.onDelete = action;
      else if (name === "onUpdate") reference.onUpdate = action;
    }
  }
  return reference;
}

// The kinds Fast added in PRD-162; their primary keys are NOT NULL, the older kinds' are not.
const NEW_KINDS = new Set(["uuid", "boolean", "timestamp", "json", "enum"]);

function readField(name: string, value: Node, scope: Scope): SchemaField | null {
  const field: SchemaField = {
    name,
    type: "",
    primaryKey: false,
    autoIncrement: false,
    notNull: false,
    unique: false,
  };
  // The chain is read outside in, so the last modifier comes first; checks are put back in order.
  const checks: string[] = [];
  let explicitDefault = false;
  let current: unknown = value;
  while (isNode(current) && current.type === "CallExpression") {
    const callee = current.callee;
    if (!isNode(callee) || callee.type !== "MemberExpression") return null;
    const method = keyName(callee.property);
    const object = callee.object;
    const args = (current.arguments as unknown[] | undefined) ?? [];
    if (isNode(object) && object.type === "Identifier" && Object.is(object.name, "column")) {
      field.type = method ?? "";
      if (method === "enum") {
        const given = unwrap(args[0]);
        const values =
          isNode(given) && given.type === "Identifier"
            ? scope.arrays.get(given.name as string)
            : stringArray(given);
        if (values !== undefined && values !== null) field.values = values;
      }
      const typeArguments = current.typeArguments;
      if (method === "json" && isNode(typeArguments)) {
        const [param] = (typeArguments.params as Node[] | undefined) ?? [];
        if (param !== undefined) field.jsonType = scope.source.slice(param.start, param.end);
      }
      if (NEW_KINDS.has(field.type) && field.primaryKey) field.notNull = true;
      if (field.type === "uuid" && !explicitDefault && field.references === undefined) {
        field.defaultUuid = true;
      }
      if (checks.length > 0) field.checks = checks.reverse();
      return orderedField(field);
    }
    if (method === "primaryKey") field.primaryKey = true;
    else if (method === "autoIncrement") field.autoIncrement = true;
    else if (method === "notNull") field.notNull = true;
    else if (method === "unique") field.unique = true;
    else if (method === "defaultNow") {
      explicitDefault = true;
      field.defaultNow = true;
    } else if (method === "onUpdateNow") field.onUpdateNow = true;
    else if (method === "default") {
      explicitDefault = true;
      const expression = sqlText(args[0], scope);
      const given = literal(args[0]);
      if (expression !== undefined) field.defaultSql = expression;
      else if (given !== undefined) field.default = given;
    } else if (method === "references") {
      const reference = readReference(args, scope);
      if (reference !== null) field.references = reference;
    } else if (method === "check") {
      const expression = sqlText(args[0], scope);
      if (expression !== undefined) checks.push(expression);
    }
    current = object;
  }
  return null;
}

// One key order whatever order the modifiers were chained in, so the output compares stably.
const FIELD_KEYS: (keyof SchemaField)[] = [
  "name",
  "type",
  "primaryKey",
  "autoIncrement",
  "notNull",
  "unique",
  "default",
  "defaultSql",
  "defaultNow",
  "defaultUuid",
  "onUpdateNow",
  "values",
  "jsonType",
  "references",
  "checks",
];

function orderedField(field: SchemaField): SchemaField {
  const ordered: Record<string, unknown> = {};
  for (const key of FIELD_KEYS) if (key in field) ordered[key] = field[key];
  return ordered as unknown as SchemaField;
}

function isTableCall(node: unknown): node is Node {
  return (
    isNode(node) &&
    node.type === "CallExpression" &&
    isNode(node.callee) &&
    node.callee.type === "Identifier" &&
    Object.is(node.callee.name, "table")
  );
}

function readTable(call: Node, key: string | null, scope: Scope): SchemaEntity | null {
  const [nameArg, columnsArg] = (call.arguments as unknown[] | undefined) ?? [];
  const table = literal(nameArg);
  if (typeof table !== "string" || !isNode(columnsArg) || columnsArg.type !== "ObjectExpression") {
    return null;
  }
  const fields: SchemaField[] = [];
  for (const property of (columnsArg.properties as unknown[]) ?? []) {
    if (!isNode(property) || property.type !== "Property" || !isNode(property.value)) continue;
    const name = keyName(property.key);
    const field = name === null ? null : readField(name, property.value, scope);
    if (field !== null) fields.push(field);
  }
  return { name: key ?? table, table, fields };
}

function declaredNames(statement: Node): string[] {
  const inner = isNode(statement.declaration) ? statement.declaration : statement;
  if (inner.type === "ImportDeclaration") {
    return ((inner.specifiers as Node[] | undefined) ?? [])
      .map((specifier) => keyName(specifier.local))
      .filter((name): name is string => name !== null);
  }
  if (inner.type === "VariableDeclaration") {
    return ((inner.declarations as Node[] | undefined) ?? [])
      .map((declarator) => keyName(declarator.id))
      .filter((name): name is string => name !== null);
  }
  const id = keyName(inner.id);
  return id === null ? [] : [id];
}

export function parseSchemaSource(source: string): SchemaSource {
  const { program } = parseSync(DB_MODULE, source, { sourceType: "module", lang: "ts" });
  const body = ((program as unknown as Node).body as Node[] | undefined) ?? [];
  const scope: Scope = { source, arrays: new Map(), tables: new Map() };
  const declarations: SchemaDeclaration[] = [];
  const topLevelNames: string[] = [];
  for (const statement of body) {
    topLevelNames.push(...declaredNames(statement));
    const inner = isNode(statement.declaration) ? statement.declaration : statement;
    if (inner.type !== "VariableDeclaration") continue;
    for (const declarator of (inner.declarations as Node[] | undefined) ?? []) {
      const binding = keyName(declarator.id);
      if (binding === null) continue;
      const values = stringArray(declarator.init);
      if (values !== null) scope.arrays.set(binding, values);
      if (isTableCall(declarator.init)) {
        const table = literal(((declarator.init.arguments as unknown[]) ?? [])[0]);
        if (typeof table === "string") {
          scope.tables.set(binding, table);
          declarations.push({ binding, table, start: statement.start });
        }
      }
    }
  }

  const found: { entity: SchemaEntity; binding: string | null }[] = [];
  // A const table is named by its key in the schema object: `schema: { members: users }`.
  const schemaKeys = new Map<string, string>();
  let schemaObjectEnd: number | null = null;
  let schemaHasEntries = false;
  const allSchemaKeys: string[] = [];
  let lastEntryEnd: number | null = null;
  let createDbStatementStart: number | null = null;
  function walk(node: Node, key: string | null, statement: Node): void {
    if (node.type === "Property" && isNode(node.value)) {
      const name = keyName(node.key);
      if (Object.is(name, "schema") && node.value.type === "ObjectExpression") {
        schemaObjectEnd = node.value.end - 1;
        createDbStatementStart = statement.start;
        const properties = (node.value.properties as unknown[]) ?? [];
        schemaHasEntries = properties.length > 0;
        const last = properties.at(-1);
        lastEntryEnd = isNode(last) ? last.end : null;
        for (const property of properties) {
          if (!isNode(property) || property.type !== "Property") continue;
          const anyKey = keyName(property.key);
          if (anyKey !== null) allSchemaKeys.push(anyKey);
          const value = unwrap(property.value);
          const propertyKey = keyName(property.key);
          if (isNode(value) && value.type === "Identifier" && propertyKey !== null) {
            schemaKeys.set(value.name as string, propertyKey);
          }
        }
      }
      walk(node.value, name, statement);
      return;
    }
    if (node.type === "VariableDeclarator" && isTableCall(node.init)) {
      const entity = readTable(node.init, null, scope);
      if (entity !== null) found.push({ entity, binding: keyName(node.id) });
      return;
    }
    if (isTableCall(node)) {
      const entity = readTable(node, key, scope);
      if (entity !== null) found.push({ entity, binding: null });
      return;
    }
    for (const child of children(node)) walk(child, null, statement);
  }
  for (const statement of body) walk(statement, null, statement);
  const entities = found.map(({ entity, binding }) => {
    const key = binding === null ? undefined : schemaKeys.get(binding);
    return key === undefined ? entity : { ...entity, name: key };
  });
  return {
    entities,
    schemaObjectEnd,
    schemaHasEntries,
    schemaKeys: allSchemaKeys,
    lastEntryEnd,
    declarations,
    createDbStatementStart,
    topLevelNames,
  };
}

export interface ReadSchemaResult {
  source: string | null;
  entities: SchemaEntity[];
  migrations: string[];
}

/** Up migrations in db/migrations, app-relative and in order. */
export function listMigrations(root: string): string[] {
  const dir = join(root, "db", "migrations");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql") && !name.endsWith(".down.sql"))
    .sort(compareMigrations)
    .map((name) => `db/migrations/${name}`);
}

export function readSchema(root: string): ReadSchemaResult {
  const path = join(root, DB_MODULE);
  if (!existsSync(path)) return { source: null, entities: [], migrations: listMigrations(root) };
  const { entities } = parseSchemaSource(readFileSync(path, "utf8"));
  return { source: DB_MODULE, entities, migrations: listMigrations(root) };
}
