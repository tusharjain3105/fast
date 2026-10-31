import { error, publish } from "@fast/core";
import { z } from "zod";

import db from "../db";
import { canSeeZone } from "./admin/access.server";
import { accountFromRequest } from "./auth/session.server";
import type { DisputeMessage } from "./disputes.server";

/** What a chat page sends: only typing; messages go through the write rpcs, which answer errors. */
export const ChatIn = z.object({ type: z.literal("typing") });

const MessageOut = z.object({
  id: z.number(),
  authorRole: z.enum(["passenger", "staff", "system"]),
  body: z.string(),
  at: z.number(),
});

export const ChatOut = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), message: MessageOut, status: z.string() }),
  z.object({ type: z.literal("typing"), role: z.enum(["passenger", "staff"]) }),
]);
export type ChatFrame = z.infer<typeof ChatOut>;

export interface ChatMember {
  disputeId: string;
  role: "passenger" | "staff";
}

export function chatTopic(disputeId: string): string {
  return `dispute:${disputeId}`;
}

/** Who may join a dispute's chat: its passenger, or staff of the train's zone. Throws otherwise. */
export async function chatMember(request: Request, disputeId: string): Promise<ChatMember> {
  const account = await accountFromRequest(request);
  if (account === null) throw error(401, "Sign in first.");
  const row = db._db
    .query("SELECT user_id AS userId, zone FROM disputes WHERE id = ?")
    .get(disputeId) as { userId: number; zone: string | null } | null;
  if (row === null) throw error(404, "No such dispute.");
  if (row.userId === account.id) return { disputeId, role: "passenger" };
  if (
    (account.role === "operator" || account.role === "admin") &&
    canSeeZone({ id: account.id, role: account.role, zone: account.zone }, row.zone)
  ) {
    return { disputeId, role: "staff" };
  }
  throw error(403, "Not your dispute.");
}

/** Tells everyone in the chat about the newest message and where the dispute now stands. */
export function announce(disputeId: string): void {
  const row = db._db
    .query(
      `SELECT m.id, m.author_role AS authorRole, m.body, m.at, d.status
       FROM dispute_messages m JOIN disputes d ON d.id = m.dispute_id
       WHERE m.dispute_id = ? ORDER BY m.id DESC LIMIT 1`,
    )
    .get(disputeId) as (DisputeMessage & { status: string }) | null;
  if (row === null) return;
  const { status, ...message } = row;
  const frame: ChatFrame = { type: "message", message, status };
  publish(chatTopic(disputeId), frame);
}
