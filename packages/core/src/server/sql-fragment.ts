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

// Interpolated fragments splice in and numbers print as written; anything else becomes a quoted
// literal, so a value can never turn into SQL by accident.
export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlFragment {
  let text = strings[0] ?? "";
  values.forEach((value, index) => {
    if (isSqlFragment(value)) text += value.text;
    else if (typeof value === "number" && Number.isFinite(value)) text += String(value);
    else text += quoteLiteral(String(value));
    text += strings[index + 1] ?? "";
  });
  return rawSql(text);
}
