// The app's data model as db/index.ts declares it: `table("name", { col: column.text()... })`,
// read from the source with oxc. Nothing of the app runs, so no database file is opened and an
// app with a broken env still answers.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseSync } from "../../../compiler/src/oxc";

export const DB_MODULE = "db/index.ts";

export interface SchemaField {
  name: string;
  type: string;
  primaryKey: boolean;
  autoIncrement: boolean;
  notNull: boolean;
  unique: boolean;
  default?: string | number | null;
}

export interface SchemaEntity {
  /** The key in createDb's schema object; the table name when the call stands alone. */
  name: string;
  table: string;
  fields: SchemaField[];
}

/** Byte offsets in db/index.ts that create_entity edits at. */
export interface SchemaSource {
  entities: SchemaEntity[];
  /** The end of the `schema: { ... }` object, before its closing brace; null when there is none. */
  schemaObjectEnd: number | null;
  /** True when that object holds at least one property. */
  schemaHasEntries: boolean;
}

interface Node {
  type: string;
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

function literal(node: unknown): string | number | null | undefined {
  if (!isNode(node) || node.type !== "Literal") return undefined;
  const value = node.value;
  if (typeof value === "string" || typeof value === "number" || value === null) return value;
  return undefined;
}

function readField(name: string, value: Node): SchemaField | null {
  const field: SchemaField = {
    name,
    type: "",
    primaryKey: false,
    autoIncrement: false,
    notNull: false,
    unique: false,
  };
  let current: unknown = value;
  while (isNode(current) && current.type === "CallExpression") {
    const callee = current.callee;
    if (!isNode(callee) || callee.type !== "MemberExpression") return null;
    const method = keyName(callee.property);
    const object = callee.object;
    if (isNode(object) && object.type === "Identifier" && Object.is(object.name, "column")) {
      field.type = method ?? "";
      return field;
    }
    if (method === "primaryKey") field.primaryKey = true;
    else if (method === "autoIncrement") field.autoIncrement = true;
    else if (method === "notNull") field.notNull = true;
    else if (method === "unique") field.unique = true;
    else if (method === "default") {
      const given = literal((current.arguments as unknown[] | undefined)?.[0]);
      if (given !== undefined) field.default = given;
    }
    current = object;
  }
  return null;
}

function readTable(call: Node, key: string | null): SchemaEntity | null {
  const [nameArg, columnsArg] = (call.arguments as unknown[] | undefined) ?? [];
  const table = literal(nameArg);
  if (typeof table !== "string" || !isNode(columnsArg) || columnsArg.type !== "ObjectExpression") {
    return null;
  }
  const fields: SchemaField[] = [];
  for (const property of (columnsArg.properties as unknown[]) ?? []) {
    if (!isNode(property) || property.type !== "Property" || !isNode(property.value)) continue;
    const name = keyName(property.key);
    const field = name === null ? null : readField(name, property.value);
    if (field !== null) fields.push(field);
  }
  return { name: key ?? table, table, fields };
}

export function parseSchemaSource(source: string): SchemaSource {
  const { program } = parseSync(DB_MODULE, source, { sourceType: "module", lang: "ts" });
  const entities: SchemaEntity[] = [];
  let schemaObjectEnd: number | null = null;
  let schemaHasEntries = false;
  function walk(node: Node, key: string | null): void {
    if (node.type === "Property" && isNode(node.value)) {
      const name = keyName(node.key);
      if (Object.is(name, "schema") && node.value.type === "ObjectExpression") {
        schemaObjectEnd = (node.value.end as number) - 1;
        schemaHasEntries = ((node.value.properties as unknown[]) ?? []).length > 0;
      }
      walk(node.value, name);
      return;
    }
    if (node.type === "CallExpression" && isNode(node.callee)) {
      if (node.callee.type === "Identifier" && Object.is(node.callee.name, "table")) {
        const entity = readTable(node, key);
        if (entity !== null) entities.push(entity);
        return;
      }
    }
    for (const child of children(node)) walk(child, null);
  }
  walk(program as unknown as Node, null);
  return { entities, schemaObjectEnd, schemaHasEntries };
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
    .sort()
    .map((name) => `db/migrations/${name}`);
}

export function readSchema(root: string): ReadSchemaResult {
  const path = join(root, DB_MODULE);
  if (!existsSync(path)) return { source: null, entities: [], migrations: listMigrations(root) };
  const { entities } = parseSchemaSource(readFileSync(path, "utf8"));
  return { source: DB_MODULE, entities, migrations: listMigrations(root) };
}
