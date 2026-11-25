// Accounts, devices and sign-in codes for flows/login.flow.ts. Server only.
import { isDbError, type RowOf } from "@fast/core/server";

import db from "../db";
import { sessionSecret } from "../session";
import { signInLimits } from "./sign-in-limits";

export { mailReady } from "./mail";

export interface Account {
  id: number;
  email: string;
  prefersCode: boolean;
  locked: boolean;
}

function toAccount(row: RowOf<typeof db.users> | null): Account | null {
  if (row === null) return null;
  return {
    id: row.id,
    email: row.email,
    prefersCode: row.prefersCode === 1,
    locked: row.lockedAt !== null,
  };
}

export function findAccount(email: string): Account | null {
  return toAccount(db.users.findOne({ email }));
}

export function accountById(id: number): Account | null {
  return toAccount(db.users.findOne({ id }));
}

/** Null when the email was taken between the two steps. */
export async function createAccount(email: string, password: string): Promise<Account | null> {
  const passwordHash = await Bun.password.hash(password);
  try {
    return toAccount(db.users.insert({ email, passwordHash, createdAt: new Date() }));
  } catch (err) {
    if (isDbError(err) && err.constraint === "unique") return null;
    throw err;
  }
}

export async function checkPassword(id: number, password: string): Promise<boolean> {
  const row = db.users.findOne({ id });
  return row === null ? false : Bun.password.verify(password, row.passwordHash);
}

/**
 * "No, secure my account": no more passwords, every session signed in so far ends, and no
 * device is known any more, so the one that was not the owner needs a code again.
 */
export function secureAccount(id: number): void {
  db.users.update({ id }, { lockedAt: new Date(), sessionsValidAfter: Date.now() });
  db.devices.delete({ userId: id });
}

/** A code from the mailbox proves the owner, so it lifts the lock. */
export function unlockAccount(id: number): void {
  db.users.update({ id }, { lockedAt: null });
}

export function userIdFor(email: string): number | null {
  return findAccount(email)?.id ?? null;
}

// ---------------------------------------------------------------------------
// Limits per address (lib/sign-in-limits.ts), on the app's database
// ---------------------------------------------------------------------------

export { MAX_FAILURES } from "./sign-in-limits";

export const { isLocked, claimTry, checkTry, releaseTry, failTry, clearFailures, claimCode } =
  signInLimits(db._db);

// ---------------------------------------------------------------------------
// Devices: a random id in an HttpOnly cookie, stored hashed per account
// ---------------------------------------------------------------------------

export const DEVICE_COOKIE = "blog-device";
export const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

export function deviceIdFrom(request: Request | undefined): string | null {
  const header = request?.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === DEVICE_COOKIE) return value.join("=") || null;
  }
  return null;
}

export function newDeviceId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

export function knownDevice(userId: number, deviceId: string | null): boolean {
  if (deviceId === null) return false;
  return db.devices.count({ userId, deviceHash: sha256(deviceId) }) > 0;
}

export function rememberDevice(userId: number, deviceId: string, label: string | null): void {
  const now = new Date().toISOString();
  // An upsert is beyond the table API, so this one is SQL, with every value bound.
  db.sql`INSERT INTO devices (userId, deviceHash, label, createdAt, lastSeenAt)
    VALUES (${userId}, ${sha256(deviceId)}, ${label}, ${now}, ${now})
    ON CONFLICT(userId, deviceHash) DO UPDATE SET lastSeenAt = excluded.lastSeenAt`;
}

// ---------------------------------------------------------------------------
// Sign-in codes: derived from a nonce saved with the run, so the code itself is stored nowhere
// ---------------------------------------------------------------------------

export function newCodeNonce(): string {
  return crypto.randomUUID();
}

export function signInCode(nonce: string): string {
  const mac = new Bun.CryptoHasher("sha256", sessionSecret())
    .update(`sign-in-code:${nonce}`)
    .digest();
  return String(mac.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

export function codeMatches(nonce: string | undefined, typed: string): boolean {
  if (nonce === undefined) return false;
  const expected = signInCode(nonce);
  let diff = expected.length ^ typed.length;
  for (let index = 0; index < expected.length; index++) {
    diff |= expected.charCodeAt(index) ^ (typed.charCodeAt(index) || 0);
  }
  return diff === 0;
}

/** "ada@example.com" as "a***@example.com": enough to recognise, not to harvest. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return email;
  return `${email[0]}***${email.slice(at)}`;
}
