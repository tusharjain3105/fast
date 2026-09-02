import type { Database } from "bun:sqlite";

import { RiffError } from "./errors";
import { MAX_HANDLE_LENGTH, MIN_HANDLE_LENGTH, MIN_PASSWORD_LENGTH } from "./limits";
import { demoteBlockedReason, type Role } from "./rbac";

export { MAX_HANDLE_LENGTH, MIN_HANDLE_LENGTH, MIN_PASSWORD_LENGTH } from "./limits";

/**
 * Handles appear in URLs (`/@alice`), so the character set is deliberately
 * narrow: anything that needs escaping there becomes a routing bug or a
 * lookalike account.
 */
const HANDLE = /^[a-z0-9_]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type StoredRole = Exclude<Role, "guest">;
const STORED_ROLES: readonly StoredRole[] = ["member", "moderator", "admin"];

export interface User {
  id: number;
  handle: string;
  email: string;
  displayName: string;
  bio: string;
  role: StoredRole;
  bannedAt: string | null;
  createdAt: string;
}

interface UserRow {
  id: number;
  handle: string;
  email: string;
  display_name: string;
  bio: string;
  role: StoredRole;
  banned_at: string | null;
  created_at: string;
}

// password_hash is not in the projection at all, rather than selected and then
// deleted. A User is serialised into SSR state and shipped to the browser, and
// a field that is never loaded cannot be leaked by a future refactor.
const SELECT_USER = `
  SELECT id, handle, email, display_name, bio, role, banned_at, created_at FROM users
`;

function toUser(row: UserRow): User {
  return {
    id: row.id,
    handle: row.handle,
    email: row.email,
    displayName: row.display_name,
    bio: row.bio,
    role: row.role,
    bannedAt: row.banned_at,
    createdAt: row.created_at,
  };
}

export interface SignUpInput {
  handle: string;
  email: string;
  displayName: string;
  password: string;
}

export async function signUp(database: Database, input: SignUpInput): Promise<User> {
  const handle = input.handle.trim().toLowerCase();
  const email = input.email.trim();
  const displayName = input.displayName.trim() || handle;

  if (handle.length < MIN_HANDLE_LENGTH || handle.length > MAX_HANDLE_LENGTH) {
    throw new RiffError(
      "invalid",
      `A handle is between ${MIN_HANDLE_LENGTH} and ${MAX_HANDLE_LENGTH} characters.`,
    );
  }
  if (!HANDLE.test(handle)) {
    throw new RiffError("invalid", "A handle can use letters, digits and underscores only.");
  }
  if (!EMAIL.test(email)) {
    throw new RiffError("invalid", "That does not look like an email address.");
  }
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new RiffError("invalid", `A password is at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  // argon2id, Bun's default. Unlike bcrypt it has no 72-byte input limit, so a
  // long passphrase is hashed in full rather than silently truncated.
  const passwordHash = await Bun.password.hash(input.password);

  // The very first account is an admin: role assignment requires an admin, so
  // without this there is no way to ever get one.
  const existing = database.query("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  const role: StoredRole = existing.n === 0 ? "admin" : "member";

  try {
    const row = database
      .query(
        `INSERT INTO users (handle, email, display_name, bio, password_hash, role, created_at)
         VALUES (?, ?, ?, '', ?, ?, ?)
         RETURNING id, handle, email, display_name, bio, role, banned_at, created_at`,
      )
      .get(handle, email, displayName, passwordHash, role, new Date().toISOString()) as UserRow;
    return toUser(row);
  } catch (error) {
    // The unique indexes are on lower(handle) and lower(email), so this is
    // where a case-only collision surfaces.
    const message = error instanceof Error ? error.message : "";
    if (message.includes("UNIQUE")) {
      throw new RiffError("conflict", "That handle or email is already taken.");
    }
    throw error;
  }
}

export interface SignInInput {
  /** Handle or email. */
  identifier: string;
  password: string;
}

/**
 * A dummy argon2id hash of a value nobody knows.
 *
 * Verifying against it when the account does not exist keeps the response time
 * for "no such user" in the same range as "wrong password", so sign-in cannot
 * be used to enumerate who has an account.
 *
 * Computed on first use rather than at module scope. A top-level await that
 * reaches for `Bun` runs the moment the module is imported, and this module
 * gets pulled into the client bundle by anything importing a type or a
 * constant from it, where `Bun` does not exist and the whole page dies.
 */
let dummyHash: Promise<string> | null = null;
function timingEqualiser(): Promise<string> {
  dummyHash ??= Bun.password.hash("riffline-timing-equaliser");
  return dummyHash;
}

export async function signIn(database: Database, input: SignInInput): Promise<User | null> {
  const identifier = input.identifier.trim().toLowerCase();
  const row = database
    .query(
      `SELECT id, handle, email, display_name, bio, role, banned_at, created_at, password_hash
       FROM users WHERE lower(handle) = ? OR lower(email) = ?`,
    )
    .get(identifier, identifier) as (UserRow & { password_hash: string }) | null;

  const hash = row === null ? await timingEqualiser() : row.password_hash;
  const ok = await Bun.password.verify(input.password, hash);
  // Same answer either way: a caller cannot tell a bad password from a handle
  // that was never registered.
  if (!ok || row === null) return null;

  // A banned account can still sign in. The ban is enforced by permissions, and
  // blocking sign-in would also hide the notice explaining what happened.
  return toUser(row);
}

export function findUserById(database: Database, id: number): User | null {
  const row = database.query(`${SELECT_USER} WHERE id = ?`).get(id) as UserRow | null;
  return row === null ? null : toUser(row);
}

export function findUserByHandle(database: Database, handle: string): User | null {
  const row = database
    .query(`${SELECT_USER} WHERE lower(handle) = ?`)
    .get(handle.trim().toLowerCase()) as UserRow | null;
  return row === null ? null : toUser(row);
}

export interface AssignRoleInput {
  actorId: number;
  targetId: number;
  role: StoredRole;
}

export function assignRole(database: Database, input: AssignRoleInput): User {
  if (!STORED_ROLES.includes(input.role)) {
    throw new RiffError("invalid", `"${input.role}" is not a role.`);
  }

  const actor = findUserById(database, input.actorId);
  if (actor === null) throw new RiffError("unauthenticated", "Sign in first.");
  if (actor.role !== "admin" || actor.bannedAt !== null) {
    throw new RiffError("forbidden", "Only an admin can change roles.");
  }

  const target = findUserById(database, input.targetId);
  if (target === null) throw new RiffError("not-found", "That account does not exist.");
  if (target.role === input.role) return target;

  if (input.role !== "admin") {
    const admins = database.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as {
      n: number;
    };
    if (demoteBlockedReason({ targetRole: target.role, adminCount: admins.n }) === "last-admin") {
      throw new RiffError(
        "forbidden",
        "This is the last admin. Promote someone else before demoting them.",
      );
    }
  }

  database.run("UPDATE users SET role = ? WHERE id = ?", [input.role, input.targetId]);
  return findUserById(database, input.targetId)!;
}

/** Bans an account, keeping the first ban time if it is already banned. */
export function banUser(database: Database, userId: number): boolean {
  const result = database.run("UPDATE users SET banned_at = ? WHERE id = ? AND banned_at IS NULL", [
    new Date().toISOString(),
    userId,
  ]);
  if (result.changes > 0) return true;
  return database.query("SELECT 1 AS ok FROM users WHERE id = ?").get(userId) !== null;
}

/** Lifts a ban. The role was never touched, so permissions return intact. */
export function unbanUser(database: Database, userId: number): boolean {
  return database.run("UPDATE users SET banned_at = NULL WHERE id = ?", [userId]).changes > 0;
}
