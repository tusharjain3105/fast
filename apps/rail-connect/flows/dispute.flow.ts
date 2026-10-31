// One passenger's complaint about one booking, worked by the operators of the train's zone.
//
// opened --open--> awaiting_operator --reply (staff)--> awaiting_passenger --reply (passenger)--> awaiting_operator
//                  awaiting_operator --after 24h--> escalated (admins told)
//   any open state --resolve | reject (staff)--> resolved | rejected --reopen (passenger)--> awaiting_operator
//                                                resolved | rejected --after 7d--> closed
import type { Database } from "bun:sqlite";

import { flow, ignore } from "@fast/core/flow";
import { z } from "zod";

import db from "../db";
import { notify } from "../server/adapters/notify/index.server";
import { audit } from "../server/admin/audit.server";

const Message = z.object({ text: z.string().trim().min(1).max(2000) });

type Writer = { write(fn: (tx: Database) => void): void };

/** `staff:<id>` or `user:<id>`, as the server functions send them. */
function who(actor: unknown): { role: "staff" | "passenger"; id: number } | null {
  if (typeof actor !== "string") return null;
  const [role, id] = actor.split(":");
  const number = Number(id);
  if (!Number.isInteger(number)) return null;
  if (role === "staff") return { role: "staff", id: number };
  if (role === "user") return { role: "passenger", id: number };
  return null;
}

function record(
  database: Writer,
  disputeId: string,
  author: { role: string; id: number } | null,
  text: string,
): void {
  database.write((tx) =>
    tx.run(
      "INSERT INTO dispute_messages (dispute_id, author_id, author_role, body, at) VALUES (?, ?, ?, ?, ?)",
      [disputeId, author?.id ?? null, author?.role ?? "system", text, Date.now()],
    ),
  );
}

function setStatus(database: Writer, disputeId: string, status: string, resolution?: string): void {
  database.write((tx) =>
    tx.run(
      "UPDATE disputes SET status = ?, resolution = coalesce(?, resolution), updated_at = ? WHERE id = ?",
      [status, resolution ?? null, Date.now(), disputeId],
    ),
  );
}

const statusOnEnter =
  (status: string) =>
  ({ data, db: database }: { data: { disputeId: string }; db: Writer }): void =>
    setStatus(database, data.disputeId, status);

const NOT_YOURS = {
  text: "Only the passenger who raised this dispute or the console can write here.",
};
const STAFF_ONLY = { text: "Only an operator or an admin can close a dispute." };

export const dispute = flow("dispute", {
  data: z.object({
    disputeId: z.string(),
    pnr: z.string(),
    userId: z.number(),
    zone: z.string().nullable(),
    category: z.string(),
  }),
  per: ({ disputeId }: { disputeId: string }) => disputeId,
  from: "server",
  initial: "opened",

  effects: {
    escalate: async ({ disputeId, pnr }: { disputeId: string; pnr: string }, { key }) => {
      const admins = db._db
        .query("SELECT id, email, mobile FROM users WHERE role = 'admin'")
        .all() as { id: number; email: string | null; mobile: string }[];
      for (const admin of admins) {
        const text = `Dispute ${disputeId} on PNR ${pnr} had no operator reply in 24 hours.`;
        if (admin.email === null)
          await notify.sms(admin.mobile, text, { key: `${key}:${admin.id}` });
        else
          await notify.email(admin.email, "Dispute escalated", text, { key: `${key}:${admin.id}` });
      }
    },
  },

  on: {
    // Staff close a dispute from any open state; the final and the closing states refuse it below.
    resolve: {
      input: Message,
      handle: ({ input, data, actor, db: database, to, fail }) => {
        const author = who(actor);
        if (author?.role !== "staff") return fail(STAFF_ONLY);
        record(database, data.disputeId, author, input.text);
        setStatus(database, data.disputeId, "resolved", input.text);
        database.write((tx) =>
          audit(tx, {
            actor: author.id,
            action: "dispute.resolve",
            entity: "dispute",
            entityId: data.disputeId,
            after: { status: "resolved", note: input.text },
          }),
        );
        return to("resolved");
      },
    },
    reject: {
      input: Message,
      handle: ({ input, data, actor, db: database, to, fail }) => {
        const author = who(actor);
        if (author?.role !== "staff") return fail(STAFF_ONLY);
        record(database, data.disputeId, author, input.text);
        setStatus(database, data.disputeId, "rejected", input.text);
        database.write((tx) =>
          audit(tx, {
            actor: author.id,
            action: "dispute.reject",
            entity: "dispute",
            entityId: data.disputeId,
            after: { status: "rejected", note: input.text },
          }),
        );
        return to("rejected");
      },
    },
    reply: {
      input: Message,
      handle: ({ input, data, actor, db: database, to, fail }) => {
        const author = who(actor);
        if (author === null || (author.role === "passenger" && author.id !== data.userId)) {
          return fail(NOT_YOURS);
        }
        record(database, data.disputeId, author, input.text);
        return to(author.role === "staff" ? "awaiting_passenger" : "awaiting_operator");
      },
    },
    // Only a resolved or rejected dispute takes it; the open states ignore it.
    reopen: {
      input: Message,
      handle: ({ input, data, actor, db: database, to, fail }) => {
        const author = who(actor);
        if (author?.role !== "passenger" || author.id !== data.userId) return fail(NOT_YOURS);
        record(database, data.disputeId, author, input.text);
        return to("awaiting_operator");
      },
    },
  },

  states: {
    opened: {
      on: {
        open: {
          input: Message,
          handle: ({ input, data, actor, db: database, to, fail }) => {
            const author = who(actor);
            if (author?.role !== "passenger" || author.id !== data.userId) return fail(NOT_YOURS);
            record(database, data.disputeId, author, input.text);
            return to("awaiting_operator");
          },
        },
        reply: ignore,
        resolve: ignore,
        reject: ignore,
        reopen: ignore,
      },
    },
    awaiting_operator: {
      title: "Waiting for the operator",
      enter: statusOnEnter("awaiting_operator"),
      after: { "24h": "escalated" },
      on: { reopen: ignore },
    },
    awaiting_passenger: {
      title: "Waiting for you",
      enter: statusOnEnter("awaiting_passenger"),
      on: { reopen: ignore },
    },
    escalated: {
      title: "Escalated to admins",
      enter({ data, db: database, effect, actor }) {
        setStatus(database, data.disputeId, "escalated");
        // The SLA timer enters this state; a passenger's message re-enters it and must not alert again.
        if (who(actor) === null) effect("escalate", { disputeId: data.disputeId, pnr: data.pnr });
      },
      on: {
        // A passenger adding detail keeps it with the admins rather than resetting the clock.
        reply: {
          input: Message,
          handle: ({ input, data, actor, db: database, to, fail }) => {
            const author = who(actor);
            if (author === null || (author.role === "passenger" && author.id !== data.userId)) {
              return fail(NOT_YOURS);
            }
            record(database, data.disputeId, author, input.text);
            return author.role === "staff" ? to("awaiting_passenger") : to("escalated");
          },
        },
        reopen: ignore,
      },
    },
    resolved: {
      title: "Resolved",
      after: { "7d": "closed" },
      on: { reply: ignore, resolve: ignore, reject: ignore },
    },
    rejected: {
      title: "Rejected",
      after: { "7d": "closed" },
      on: { reply: ignore, resolve: ignore, reject: ignore },
    },
    closed: { final: true, title: "Closed", enter: statusOnEnter("closed") },
  },
});
