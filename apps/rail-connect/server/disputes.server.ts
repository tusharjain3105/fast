import { error } from "@fast/core";
import { rpc } from "@fast/core/server";
import { z } from "zod";

import { DISPUTE_CATEGORIES, type DisputeCategory } from "../configs/disputes.config";
import db from "../db";
import { dispute } from "../flows/dispute.flow";
import { canSeeZone, requireStaff } from "./admin/access.server";
import { currentUser } from "./auth/session.server";
import { announce } from "./dispute-chat.server";
import { withinLimit } from "./limits.server";

const OPEN_STATUSES = ["opened", "awaiting_operator", "awaiting_passenger", "escalated"];
const CATEGORY_KEYS = Object.keys(DISPUTE_CATEGORIES) as [DisputeCategory, ...DisputeCategory[]];

export interface DisputeSummary {
  id: string;
  pnr: string;
  category: string;
  status: string;
  zone: string | null;
  updatedAt: number;
}

export interface DisputeMessage {
  id: number;
  authorRole: "passenger" | "staff" | "system";
  body: string;
  at: number;
}

export interface DisputeThread extends DisputeSummary {
  userId: number;
  resolution: string | null;
  messages: DisputeMessage[];
}

/** Whether `userId` may raise a dispute on `pnr`: their own booking with no dispute still open. */
export function raiseCheck(
  userId: number,
  pnr: string,
): { ok: true; zone: string | null } | { ok: false; reason: string } {
  const row = db._db
    .query(
      "SELECT t.zone FROM bookings b JOIN trains t ON t.number = b.train WHERE b.pnr = ? AND b.user_id = ?",
    )
    .get(pnr, userId) as { zone: string | null } | null;
  if (row === null) return { ok: false, reason: "No such booking." };
  const open = db._db
    .query(
      `SELECT id FROM disputes WHERE pnr = ? AND status IN (${OPEN_STATUSES.map(() => "?").join(", ")})`,
    )
    .get(pnr, ...OPEN_STATUSES) as { id: string } | null;
  if (open !== null) return { ok: false, reason: "This booking already has an open dispute." };
  return { ok: true, zone: row.zone };
}

export function disputeMessages(disputeId: string): DisputeMessage[] {
  return db._db
    .query(
      "SELECT id, author_role AS authorRole, body, at FROM dispute_messages WHERE dispute_id = ? ORDER BY id",
    )
    .all(disputeId) as DisputeMessage[];
}

function threadRow(disputeId: string): Omit<DisputeThread, "messages"> | null {
  return db._db
    .query(
      `SELECT id, pnr, category, status, zone, user_id AS userId, resolution, updated_at AS updatedAt
       FROM disputes WHERE id = ?`,
    )
    .get(disputeId) as Omit<DisputeThread, "messages"> | null;
}

/** The thread as its passenger sees it; null for anyone else's. */
export function disputeForUser(disputeId: string, userId: number): DisputeThread | null {
  const row = threadRow(disputeId);
  if (row === null || row.userId !== userId) return null;
  return { ...row, messages: disputeMessages(disputeId) };
}

/** The thread as the console sees it; null outside the staff member's zone. */
export function disputeForStaff(disputeId: string): DisputeThread | null {
  const staff = requireStaff();
  const row = threadRow(disputeId);
  if (row === null || !canSeeZone(staff, row.zone)) return null;
  return { ...row, messages: disputeMessages(disputeId) };
}

export function disputesOf(userId: number): DisputeSummary[] {
  return db._db
    .query(
      `SELECT id, pnr, category, status, zone, updated_at AS updatedAt FROM disputes
       WHERE user_id = ? ORDER BY updated_at DESC`,
    )
    .all(userId) as DisputeSummary[];
}

function requireUser(): { id: number; role: string } {
  const user = currentUser();
  if (user === null) throw error(401, "Sign in first.");
  return user;
}

export const raiseDispute = rpc(
  z.tuple([
    z.object({
      pnr: z.string().regex(/^\d{10}$/),
      category: z.enum(CATEGORY_KEYS),
      text: z.string().trim().min(10).max(2000),
    }),
  ]),
  async ({ pnr, category, text }) => {
    const user = requireUser();
    withinLimit("disputeRaise");
    const check = raiseCheck(user.id, pnr);
    if (!check.ok) throw error(409, check.reason);
    const disputeId = `dp_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const now = Date.now();
    db._db.run(
      `INSERT INTO disputes (id, pnr, user_id, zone, category, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'opened', ?, ?)`,
      [disputeId, pnr, user.id, check.zone, category, now, now],
    );
    try {
      await dispute.start({ disputeId, pnr, userId: user.id, zone: check.zone, category });
      await dispute.send(
        { disputeId },
        "open",
        { text },
        { actor: `user:${user.id}`, eventId: `open:${disputeId}` },
      );
    } catch (cause) {
      // A row without its run would block every later dispute on this booking.
      db._db.run("DELETE FROM disputes WHERE id = ? AND status = 'opened'", [disputeId]);
      throw cause;
    }
    return { id: disputeId };
  },
  { response: z.object({ id: z.string() }) },
);

const DisputeId = z.string().regex(/^dp_[a-f0-9]{16}$/);
const Text = z.string().trim().min(1).max(2000);
const SendResult = z.object({ ok: z.boolean(), error: z.string().nullable() });

function outcome(result: { applied: boolean; errors?: Record<string, string>; reason?: string }): {
  ok: boolean;
  error: string | null;
} {
  if (result.applied) return { ok: true, error: null };
  return {
    ok: false,
    error:
      result.errors?.text ??
      (result.reason === "ignored" ? "This dispute is not open for that." : "Not sent."),
  };
}

/** A passenger's message to their own dispute, or a reopen when it was resolved or rejected. */
export const passengerWrite = rpc(
  z.tuple([z.object({ id: DisputeId, text: Text, reopen: z.boolean().default(false) })]),
  async ({ id, text, reopen }) => {
    const user = requireUser();
    withinLimit("disputeMessage");
    if (disputeForUser(id, user.id) === null) throw error(404, "No such dispute.");
    const result = outcome(
      await dispute.send(
        { disputeId: id },
        reopen ? "reopen" : "reply",
        { text },
        { actor: `user:${user.id}` },
      ),
    );
    if (result.ok) announce(id);
    return result;
  },
  { response: SendResult },
);

/** A console reply, resolution or rejection, for a dispute in the staff member's zone. */
export const staffWrite = rpc(
  z.tuple([
    z.object({ id: DisputeId, text: Text, action: z.enum(["reply", "resolve", "reject"]) }),
  ]),
  async ({ id, text, action }) => {
    const staff = requireStaff();
    withinLimit("disputeMessage");
    if (disputeForStaff(id) === null) throw error(404, "No such dispute.");
    const result = outcome(
      await dispute.send({ disputeId: id }, action, { text }, { actor: `staff:${staff.id}` }),
    );
    if (result.ok) announce(id);
    return result;
  },
  { response: SendResult },
);

export const disputeThread = rpc(z.tuple([DisputeId]), async (id) => {
  const user = requireUser();
  const thread =
    disputeForUser(id, user.id) ?? (user.role === "passenger" ? null : disputeForStaff(id));
  if (thread === null) throw error(404, "No such dispute.");
  return thread;
});
