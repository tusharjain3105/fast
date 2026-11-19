import type { Database } from "bun:sqlite";

export interface AuditEntry {
  actor: number;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

/** Records an operator or admin write; call it inside the write's own transaction. */
export function audit(tx: Database, entry: AuditEntry): void {
  tx.run(
    "INSERT INTO audit_log (actor, action, entity, entity_id, before, after, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      entry.actor,
      entry.action,
      entry.entity,
      entry.entityId,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
      Date.now(),
    ],
  );
}
