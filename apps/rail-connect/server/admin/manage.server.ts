import { error } from "@fast/core";
import { rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../../db";
import { refund } from "../../flows/refund.flow";
import { requireAdmin } from "./access.server";
import { audit } from "./audit.server";

export interface PendingRefund {
  id: string;
  pnr: string;
  train: string;
  zone: string | null;
  amount: number;
  reason: string;
  status: string;
  createdAt: number;
}

/** Refunds waiting for an admin, oldest first, and those decided in the last day. */
export function pendingRefunds(now: number = Date.now()): PendingRefund[] {
  return db._db
    .query(
      `SELECT r.id, r.pnr, b.train, t.zone, r.amount, r.reason, r.status, r.created_at AS createdAt
       FROM refunds r JOIN bookings b ON b.pnr = r.pnr JOIN trains t ON t.number = b.train
       WHERE r.status = 'needs_approval' OR (r.decided_by LIKE 'admin:%' AND r.created_at > ?)
       ORDER BY r.status = 'needs_approval' DESC, r.created_at`,
    )
    .all(now - 86_400_000) as PendingRefund[];
}

export const decideRefund = rpc(
  z.tuple([
    z.object({
      id: z.string().min(1).max(64),
      decision: z.enum(["approve", "reject"]),
      reason: z.string().trim().min(3).max(500).optional(),
    }),
  ]),
  async ({ id, decision, reason }) => {
    const admin = requireAdmin();
    if (decision === "reject" && reason === undefined) throw error(400, "Give a reason to reject.");
    // One event id per refund and decision: a double click is a duplicate, never a second payout.
    const result = await refund.send(
      { refundId: id },
      decision,
      decision === "reject" ? { reason } : undefined,
      { actor: `admin:${admin.id}`, eventId: `${decision}:${id}` },
    );
    // A replay of this decision is fine; another admin having decided first is not.
    if (!result.applied && result.duplicate !== true) {
      throw error(409, "Another admin already decided this refund.");
    }
    const row = db._db.query("SELECT status FROM refunds WHERE id = ?").get(id) as {
      status: string;
    } | null;
    if (row === null) throw error(404, "No such refund.");
    return { status: row.status };
  },
  { response: z.object({ status: z.string() }) },
);

export interface UserRow {
  id: number;
  mobile: string;
  email: string | null;
  name: string;
  role: "passenger" | "operator" | "admin";
  zone: string | null;
}

export function findUsers(search: string): UserRow[] {
  const like = `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  return db._db
    .query(
      `SELECT id, mobile, email, name, role, zone FROM users
       WHERE mobile LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\' OR coalesce(email, '') LIKE ?1 ESCAPE '\\'
       ORDER BY role != 'passenger' DESC, id LIMIT 50`,
    )
    .all(like) as UserRow[];
}

/** Zones that run at least one train: the only zones an operator can be given. */
export function zones(): string[] {
  return (
    db._db.query("SELECT DISTINCT zone FROM trains WHERE zone IS NOT NULL ORDER BY zone").all() as {
      zone: string;
    }[]
  ).map((row) => row.zone);
}

export const setRole = rpc(
  z.tuple([
    z.object({
      id: z.number().int().positive(),
      role: z.enum(["passenger", "operator", "admin"]),
      zone: z.string().trim().toUpperCase().max(8).nullable(),
    }),
  ]),
  async ({ id, role, zone }) => {
    const admin = requireAdmin();
    if (id === admin.id) throw error(409, "Ask another admin to change your own role.");
    const nextZone = role === "operator" ? zone : null;
    if (role === "operator" && (nextZone === null || !zones().includes(nextZone))) {
      throw error(400, "An operator needs a zone that runs trains.");
    }
    const database = db._db;
    database.transaction(() => {
      const before = database.query("SELECT role, zone FROM users WHERE id = ?").get(id) as {
        role: string;
        zone: string | null;
      } | null;
      if (before === null) throw error(404, "No such user.");
      database.run("UPDATE users SET role = ?, zone = ? WHERE id = ?", [role, nextZone, id]);
      audit(database, {
        actor: admin.id,
        action: "user.role",
        entity: "user",
        entityId: String(id),
        before,
        after: { role, zone: nextZone },
      });
    })();
    return { role, zone: nextZone };
  },
  { response: z.object({ role: z.string(), zone: z.string().nullable() }) },
);

export interface OutboxRow {
  id: number;
  channel: string;
  recipient: string;
  subject: string | null;
  body: string;
  createdAt: number;
}

export function outbox(): OutboxRow[] {
  return db._db
    .query(
      "SELECT id, channel, recipient, subject, body, created_at AS createdAt FROM outbox ORDER BY id DESC LIMIT 100",
    )
    .all() as OutboxRow[];
}

export interface AuditRow {
  id: number;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string;
  before: string | null;
  after: string | null;
  at: number;
}

export function auditLog(entity: string): AuditRow[] {
  return db._db
    .query(
      `SELECT a.id, u.name AS actorName, a.action, a.entity, a.entity_id AS entityId, a.before, a.after, a.at
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor
       WHERE ?1 = '' OR a.entity = ?1 ORDER BY a.id DESC LIMIT 100`,
    )
    .all(entity) as AuditRow[];
}
