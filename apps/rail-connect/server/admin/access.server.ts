// Who may use the operations console, and what they may see. Checked in the (admin) middleware
// and again in every console server function: Fast's rpc() does not authorize on its own.
import { error } from "@fast/core";

import { currentUser } from "../auth/session.server";

export interface Staff {
  id: number;
  role: "operator" | "admin";
  /** An operator's railway zone; null for admins, who see every zone. */
  zone: string | null;
}

export function requireStaff(): Staff {
  const user = currentUser();
  if (user === null) throw error(401, "Sign in to use the console.");
  if (user.role !== "operator" && user.role !== "admin")
    throw error(403, "The console is for operators.");
  return { id: user.id, role: user.role, zone: user.zone };
}

export function requireAdmin(): Staff {
  const staff = requireStaff();
  if (staff.role !== "admin") throw error(403, "Only admins can do that.");
  return staff;
}

/** Whether `staff` may see something run by `zone` (a train's zone). */
export function canSeeZone(staff: Staff, zone: string | null): boolean {
  if (staff.role === "admin") return true;
  return staff.zone !== null && zone === staff.zone;
}

/** A SQL condition on a trains alias limiting rows to what `staff` may see. */
export function zoneCondition(staff: Staff, alias = "t"): { sql: string; params: string[] } {
  return staff.role === "admin"
    ? { sql: "1 = 1", params: [] }
    : { sql: `${alias}.zone = ?`, params: [staff.zone ?? ""] };
}
