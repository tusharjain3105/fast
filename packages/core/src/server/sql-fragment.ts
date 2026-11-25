// The `sql` tag for schema DDL: an expression default or a CHECK, written into the SQL as is.

const SQL_FRAGMENT: unique symbol = Symbol.for("fast.sql");

/** Raw SQL from the `sql` tag. */
export interface SqlFragment {
  readonly [SQL_FRAGMENT]: true;
  readonly text: string;
}

export function isSqlFragment(value: unknown): value is SqlFragment {
  return typeof value === "object" && value !== null && SQL_FRAGMENT in value;
}

export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function rawSql(text: string): SqlFragment {
  return { [SQL_FRAGMENT]: true, text };
}

function valueSQL(value: unknown): string {
  if (isSqlFragment(value)) return value.text;
  if (value === null) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "bigint") return String(value);
  if (typeof value === "string") return quoteLiteral(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(`sql\`\`: a value must be a finite number, got ${value}`);
    return String(value);
  }
  if (value instanceof Date) return quoteLiteral(value.toISOString());
  if (value === undefined) throw new Error("sql``: a value is undefined; pass null for SQL NULL");
  if (typeof value === "function" || typeof value === "symbol") {
    throw new Error(`sql\`\`: a ${typeof value} cannot be a value`);
  }
  throw new Error(
    "sql``: an object or array cannot be a value; pass JSON.stringify(value) to store it as text",
  );
}

// Fragments splice in; every other value becomes an SQL literal, so a value never turns into SQL.
export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlFragment {
  let text = strings[0] ?? "";
  values.forEach((value, index) => {
    text += valueSQL(value) + (strings[index + 1] ?? "");
  });
  return rawSql(text);
}
