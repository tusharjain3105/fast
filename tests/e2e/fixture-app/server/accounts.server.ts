// PRD-145: server functions with schemas. The stored row carries a password hash the
// response schema does not declare, so it must never reach a browser.
import { rpc } from "@fast/core/server";
import { z } from "zod";

export const PASSWORD_HASH = "PASSWORD_HASH_MARKER_MUST_NOT_SHIP";

const Account = z.object({ id: z.number(), email: z.string() });

// What a database read returns: every column.
export function accountRow(): { id: number; email: string; passwordHash: string } {
  return { id: 1, email: "ada@fast.dev", passwordHash: PASSWORD_HASH };
}

export const getAccount = rpc(async () => accountRow(), { response: Account });

export const renameRiff = rpc(
  z.tuple([z.string().trim().min(1, "A riff needs a title."), z.number().int().min(40).max(240)]),
  async (title, bpm) => `${title} at ${bpm} bpm`,
);
