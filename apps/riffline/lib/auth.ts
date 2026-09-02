import { RiffError } from "../domain/errors";
import type { Actor } from "../domain/rbac";
import { findUserById, type User } from "../domain/users";
import { db } from "./db";
import { session } from "./session";

/**
 * The signed-in user, or null.
 *
 * The session cookie holds only the user id, so role and ban state are read
 * fresh on every request. Storing the role in the cookie would mean a ban or a
 * demotion did not take effect until the user happened to sign out.
 */
export async function currentUser(request: Request): Promise<User | null> {
  const data = await session.get(request);
  if (data === null) return null;
  return findUserById(db, data.userId);
}

/** The permission-check shape for the signed-in user. */
export function toActor(user: User | null): Actor {
  if (user === null) return null;
  return { id: user.id, role: user.role, bannedAt: user.bannedAt };
}

export async function requireUser(request: Request): Promise<User> {
  const user = await currentUser(request);
  if (user === null) throw new RiffError("unauthenticated", "Sign in to do that.");
  return user;
}
