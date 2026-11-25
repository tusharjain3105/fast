// What one column row of the Database panel shows. Pure, so it is unit-tested.

export interface PanelColumn {
  name: string;
  type: string;
  /** Absent from a Studio older than PRD-162's column kinds; the storage type stands in. */
  kind?: string;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
  default?: string;
  values?: readonly string[];
  onUpdateNow?: boolean;
  references?: { table: string; column: string; onDelete?: string; onUpdate?: string };
}

export interface ColumnChip {
  text: string;
  tone: string;
}

export function columnKind(column: PanelColumn): string {
  const kind = (column.kind ?? column.type).toLowerCase();
  if (kind === "enum" && column.values !== undefined) return `enum: ${column.values.join(", ")}`;
  return kind;
}

function referenceText(reference: NonNullable<PanelColumn["references"]>): string {
  const actions: string[] = [];
  if (reference.onDelete !== undefined) actions.push(reference.onDelete);
  if (reference.onUpdate !== undefined) actions.push(`on update ${reference.onUpdate}`);
  const target = `references ${reference.table}.${reference.column}`;
  return actions.length === 0 ? target : `${target} (${actions.join(", ")})`;
}

export function columnChips(column: PanelColumn): ColumnChip[] {
  const chips: ColumnChip[] = [];
  if (column.primaryKey) chips.push({ text: "pk", tone: "tone-srv" });
  if (column.unique && !column.primaryKey) chips.push({ text: "unique", tone: "tone-sig" });
  if (column.default !== undefined) {
    chips.push({ text: `default ${column.default}`, tone: "tone-plain" });
  }
  if (column.onUpdateNow === true) chips.push({ text: "on update now", tone: "tone-plain" });
  if (column.references !== undefined) {
    chips.push({ text: referenceText(column.references), tone: "tone-srv" });
  }
  return chips;
}
