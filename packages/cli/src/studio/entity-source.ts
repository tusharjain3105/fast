// PRD-162: the code create_entity writes for one new table. Every column is planned once, as the
// builder source db/index.ts gets, the ColumnDef the migration's SQL comes from (core's own DDL,
// so the migration and db:push agree), and the zod schema the create rpc checks.

import type { ColumnDef, ForeignKeyAction } from "@fast/core/server";

import {
  columnSQL,
  foreignKeySQL,
  NOW_SQL,
  quoteIdentifier,
} from "../../../core/src/server/db-ddl";
import { rawSql } from "../../../core/src/server/sql-fragment";
import { refuse } from "./mcp";
import { DB_MODULE, type SchemaSource } from "./read-schema";

export const FIELD_TYPES = [
  "text",
  "integer",
  "real",
  "boolean",
  "timestamp",
  "json",
  "enum",
  "reference",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const ON_DELETE = ["cascade", "restrict", "set null"] as const;

export interface FieldInput {
  name: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
  /** enum only: the allowed values. */
  values?: string[];
  /** reference only: the entity referenced, singular like create_entity's name, or its table. */
  entity?: string;
  /** reference only. Restrict unless given: deleting a parent never removes rows silently. */
  onDelete?: (typeof ON_DELETE)[number];
}

/** Names create_entity derives from the entity, in the same rules as before. */
export interface EntityNames {
  /** The snake_case plural table name, and the key in createDb's schema. */
  table: string;
  /** The const the table is bound to in db/index.ts. */
  binding: string;
  /** The row type, e.g. Post. */
  type: string;
  /** The plural for function names, e.g. Posts. */
  plural: string;
}

interface ColumnPlan {
  name: string;
  builder: string;
  def: ColumnDef;
  /** The create rpc's schema for it; null for the columns Fast fills in. */
  zod: string | null;
}

export function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

export function plural(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

export function camel(snakeName: string): string {
  return snakeName.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

function list(values: readonly string[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(", ")}]`;
}

function textZod(required: boolean): string {
  return `z.string().trim()${required ? ".min(1)" : ""}.max(10000)`;
}

/** The table a reference names, and its primary key, from what db/index.ts declares. */
interface ReferenceTarget {
  table: string;
  binding: string;
  column: string;
  kind: "uuid" | "integer" | "text";
}

function referenceTarget(
  field: FieldInput,
  entity: EntityNames,
  schema: SchemaSource | null,
): ReferenceTarget {
  const named = field.entity ?? "";
  const table = plural(snake(named));
  if (table === entity.table || named === entity.table) {
    throw refuse(
      `${field.name} references the table being created itself; self-references are not ` +
        "supported. Add the column by hand in a migration.",
    );
  }
  const found = schema?.entities.find((e) => e.table === table || e.table === named);
  if (found === undefined) {
    throw refuse(
      `${field.name} references ${named}, which ${DB_MODULE} does not declare: create the ` +
        `${named} entity first.`,
    );
  }
  const declaration = schema?.declarations.find((d) => d.table === found.table);
  const insertAt = schema?.createDbStatementStart ?? null;
  if (declaration === undefined || insertAt === null || declaration.start > insertAt) {
    throw refuse(
      `${field.name} references ${found.table}, which ${DB_MODULE} declares inside createDb's ` +
        `schema object, so the new table cannot name it. Move it to a const above createDb ` +
        `(const ${camel(found.table)} = table(${JSON.stringify(found.table)}, { ... }), then ` +
        `${found.table}: ${camel(found.table)} in the schema) and call create_entity again.`,
    );
  }
  const keys = found.fields.filter((f) => f.primaryKey);
  const key = keys[0];
  if (keys.length !== 1 || key === undefined || !["uuid", "integer", "text"].includes(key.type)) {
    throw refuse(
      `${field.name} references ${found.table}, which has no single uuid, integer or text ` +
        "primary key to reference.",
    );
  }
  // `.references(users.id)` needs the key as a property name the generated code can write.
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key.name)) {
    throw refuse(
      `${field.name} references ${found.table}, whose primary key ${JSON.stringify(key.name)} is ` +
        "not a JavaScript identifier; rename it (e.g. id) to reference it from a new table.",
    );
  }
  return {
    table: found.table,
    binding: declaration.binding,
    column: key.name,
    kind: key.type as ReferenceTarget["kind"],
  };
}

function checkField(field: FieldInput): void {
  const isEnum = field.type === "enum";
  const isReference = field.type === "reference";
  if (!isEnum && field.values !== undefined) {
    throw refuse(`${field.name}: values is for an enum field only.`);
  }
  if (!isReference && (field.entity !== undefined || field.onDelete !== undefined)) {
    throw refuse(`${field.name}: entity and onDelete are for a reference field only.`);
  }
  if (isEnum) {
    const values = field.values ?? [];
    if (values.length === 0) throw refuse(`${field.name}: an enum field needs its values.`);
    const twice = values.find((value, index) => values.indexOf(value) !== index);
    if (twice !== undefined) {
      throw refuse(`${field.name}: the value ${JSON.stringify(twice)} is listed twice.`);
    }
  }
  if (isReference) {
    if (field.entity === undefined) {
      throw refuse(`${field.name}: a reference field needs the entity it references.`);
    }
    if (field.onDelete === "set null" && field.required === true) {
      throw refuse(
        `${field.name}: onDelete "set null" cannot apply to a required field; make it optional ` +
          'or use "cascade" or "restrict".',
      );
    }
  }
}

function planField(
  field: FieldInput,
  entity: EntityNames,
  schema: SchemaSource | null,
): ColumnPlan {
  checkField(field);
  const required = field.required === true;
  let base: string;
  let def: ColumnDef;
  let zod: string;
  let reference = "";
  switch (field.type) {
    case "text":
      [base, def, zod] = ["column.text()", { type: "text" }, textZod(required)];
      break;
    case "integer":
      [base, def, zod] = ["column.integer()", { type: "integer" }, "z.number().int()"];
      break;
    case "real":
      [base, def, zod] = ["column.real()", { type: "real" }, "z.number()"];
      break;
    case "boolean":
      [base, def, zod] = ["column.boolean()", { type: "integer", kind: "boolean" }, "z.boolean()"];
      break;
    case "timestamp":
      [base, def, zod] = [
        "column.timestamp()",
        { type: "text", kind: "timestamp" },
        "z.iso.datetime({ offset: true })",
      ];
      break;
    case "json":
      [base, def, zod] = ["column.json()", { type: "text", kind: "json" }, "z.json()"];
      break;
    case "enum": {
      const values = field.values ?? [];
      [base, def, zod] = [
        `column.enum(${list(values)})`,
        { type: "text", kind: "enum", values },
        `z.enum(${list(values)})`,
      ];
      break;
    }
    case "reference": {
      const target = referenceTarget(field, entity, schema);
      const onDelete: ForeignKeyAction = field.onDelete ?? "restrict";
      if (target.kind === "uuid") {
        [base, def, zod] = ["column.uuid()", { type: "text", kind: "uuid" }, "z.uuid()"];
      } else if (target.kind === "integer") {
        [base, def, zod] = ["column.integer()", { type: "integer" }, "z.number().int()"];
      } else {
        [base, def, zod] = ["column.text()", { type: "text" }, "z.string()"];
      }
      def.references = { table: target.table, column: target.column, onDelete };
      reference = `.references(${target.binding}.${target.column}, { onDelete: ${JSON.stringify(onDelete)} })`;
      break;
    }
  }
  if (required) def.notNull = true;
  if (field.unique === true) def.unique = true;
  return {
    name: field.name,
    builder:
      base +
      (required ? ".notNull()" : "") +
      (field.unique === true ? ".unique()" : "") +
      reference,
    def,
    zod: required ? zod : `${zod}.nullable().optional()`,
  };
}

const NOW = (): ColumnDef => ({
  type: "text",
  kind: "timestamp",
  notNull: true,
  default: rawSql(NOW_SQL),
});

/** Every column of the new table: a uuid id, the fields, then created_at and updated_at. */
export function planColumns(
  fields: FieldInput[],
  entity: EntityNames,
  schema: SchemaSource | null,
): ColumnPlan[] {
  return [
    {
      name: "id",
      builder: "column.uuid().primaryKey()",
      def: { type: "text", kind: "uuid", primaryKey: true },
      zod: null,
    },
    ...fields.map((field) => planField(field, entity, schema)),
    {
      name: "created_at",
      builder: "column.timestamp().notNull().defaultNow()",
      def: NOW(),
      zod: null,
    },
    {
      name: "updated_at",
      builder: "column.timestamp().notNull().defaultNow().onUpdateNow()",
      def: { ...NOW(), onUpdateNow: true },
      zod: null,
    },
  ];
}

export function tableDeclaration(entity: EntityNames, columns: ColumnPlan[]): string {
  return [
    `const ${entity.binding} = table(${JSON.stringify(entity.table)}, {`,
    ...columns.map((column) => `  ${column.name}: ${column.builder},`),
    "});",
    "",
  ].join("\n");
}

export function schemaEntry(entity: EntityNames): string {
  return entity.binding === entity.table
    ? `${entity.binding},`
    : `${entity.table}: ${entity.binding},`;
}

export function migrationSql(entity: EntityNames, columns: ColumnPlan[]): string {
  const lines = columns.map((column) => `  ${columnSQL(column.name, column.def)}`);
  for (const column of columns) {
    if (column.def.references !== undefined) {
      lines.push(`  ${foreignKeySQL(column.name, column.def.references)}`);
    }
  }
  return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(entity.table)} (\n${lines.join(",\n")}\n);\n`;
}

/** db/index.ts with the new table declared before createDb and added to its schema object. */
export function withTable(
  source: string,
  schema: SchemaSource,
  entity: EntityNames,
  columns: ColumnPlan[],
): string {
  const end = schema.schemaObjectEnd;
  const statementStart = schema.createDbStatementStart;
  if (end === null || statementStart === null) {
    throw refuse(`${DB_MODULE} has no schema: { ... } object to add the table to.`);
  }
  if (schema.topLevelNames.includes(entity.binding)) {
    throw refuse(
      `${DB_MODULE} already declares ${entity.binding}; rename it to add the ${entity.table} table.`,
    );
  }
  // The comma goes right after the last entry, so a trailing `// comment` cannot swallow it.
  let edited = source;
  let objectEnd = end;
  const lastEnd = schema.lastEntryEnd;
  if (lastEnd !== null && !source.slice(lastEnd).trimStart().startsWith(",")) {
    edited = `${source.slice(0, lastEnd)},${source.slice(lastEnd)}`;
    objectEnd += 1;
  }
  const before = edited.slice(0, objectEnd);
  const lineStart = before.lastIndexOf("\n") + 1;
  const closingLine = before.slice(lineStart);
  let withEntry: string;
  if (closingLine.trim() === "") {
    const head = before.slice(0, lineStart).trimEnd();
    withEntry = `${head}\n${closingLine}  ${schemaEntry(entity)}\n${edited.slice(lineStart)}`;
  } else if (schema.schemaHasEntries) {
    throw refuse(
      `${DB_MODULE}'s schema object is on one line; add the table by hand or reformat it.`,
    );
  } else {
    const indent = /^\s*/.exec(closingLine)?.[0] ?? "";
    withEntry = `${before}\n${indent}    ${schemaEntry(entity)}\n${indent}  ${edited.slice(objectEnd)}`;
  }
  // The declaration goes before the createDb statement, which the entry was added after.
  return (
    withEntry.slice(0, statementStart) +
    `${tableDeclaration(entity, columns)}\n` +
    withEntry.slice(statementStart)
  );
}

export function serverModuleSource(entity: EntityNames, columns: ColumnPlan[]): string {
  const { table, type } = entity;
  const inputs = columns.filter((column) => column.zod !== null);
  const idZod = "z.uuid()";
  const object =
    inputs.length === 0
      ? ["  z.tuple([z.object({})]),"]
      : [
          "  z.tuple([",
          "    z.object({",
          ...inputs.map((column) => `      ${column.name}: ${column.zod},`),
          "    }),",
          "  ]),",
        ];
  return [
    `// Server functions for ${table}. The \`.server\` suffix keeps this file, and the SQLite`,
    "// driver behind it, out of the browser bundle; rpc() makes an export callable from a component.",
    "// A function that takes arguments declares them as a schema, which the server checks first.",
    'import { type RowOf, rpc } from "@fast/core/server";',
    'import { z } from "zod";',
    "",
    'import db from "../db";',
    "",
    `export type ${type} = RowOf<typeof db.${table}>;`,
    "",
    `export const list${entity.plural} = rpc(async (): Promise<${type}[]> => {`,
    `  return db.${table}.find(null, { orderBy: { created_at: "asc" } });`,
    "});",
    "",
    `export const get${type} = rpc(z.tuple([${idZod}]), async (id): Promise<${type} | null> => {`,
    `  return db.${table}.findOne({ id });`,
    "});",
    "",
    `export const create${type} = rpc(`,
    ...object,
    `  async (input): Promise<${type}> => {`,
    `    return db.${table}.insert(input);`,
    "  },",
    ");",
    "",
  ].join("\n");
}
