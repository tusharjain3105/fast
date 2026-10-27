// Accounts, devices and sign-in codes for flows/login.flow.ts. Server only.
import type { Database } from "bun:sqlite";

import db from "../db";
import { resolveSessionSecret } from "../session";

export { mailReady } from "./mail";

export interface Account {
  id: number;
  email: string;
  prefersCode: boolean;
  locked: boolean;
}

interface AccountRow {
  id: number;
  email: string;
  prefersCode: number;
  lockedAt: string | null;
}

function toAccount(row: AccountRow | null): Account | null {
  if (row === null) return null;
  return {
    id: row.id,
    email: row.email,
    prefersCode: row.prefersCode === 1,
    locked: row.lockedAt !== null,
  };
}

export function findAccount(email: string): Account | null {
  const row = db._db
    .query("SELECT id, email, prefersCode, lockedAt FROM users WHERE email = ?")
    .get(email) as AccountRow | null;
  return toAccount(row);
}

export function accountById(id: number): Account | null {
  const row = db._db
    .query("SELECT id, email, prefersCode, lockedAt FROM users WHERE id = ?")
    .get(id) as AccountRow | null;
  return toAccount(row);
}

/** Null when the email was taken between the two steps. */
export async function createAccount(email: string, password: string): Promise<Account | null> {
  const passwordHash = await Bun.password.hash(password);
  const created = db._db
    .query(
      "INSERT INTO users (email, passwordHash, createdAt) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING id",
    )
    .get(email, passwordHash, new Date().toISOString()) as { id: number } | null;
  return created === null ? null : findAccount(email);
}

export async function checkPassword(id: number, password: string): Promise<boolean> {
  const row = db._db.query("SELECT passwordHash FROM users WHERE id = ?").get(id) as {
    passwordHash: string;
  } | null;
  return row === null ? false : Bun.password.verify(password, row.passwordHash);
}

/**
 * "No, secure my account": no more passwords, every session signed in so far ends, and no
 * device is known any more, so the one that was not the owner needs a code again.
 */
export function secureAccount(id: number): void {
  db._db.run("UPDATE users SET lockedAt = ?, sessionsValidAfter = ? WHERE id = ?", [
    new Date().toISOString(),
    Date.now(),
    id,
  ]);
  db._db.run("DELETE FROM devices WHERE userId = ?", [id]);
}

/** A code from the mailbox proves the owner, so it lifts the lock. */
export function unlockAccount(id: number): void {
  db._db.run("UPDATE users SET lockedAt = NULL WHERE id = ?", [id]);
}

export function userIdFor(email: string): number | null {
  return findAccount(email)?.id ?? null;
}

// ---------------------------------------------------------------------------
// Limits per address, over a sliding 15 minutes: a new run or a cleared cookie starts the
// flow afresh, so the counts live here, not in the run
// ---------------------------------------------------------------------------

export const LIMIT_WINDOW_MS = 15 * 60_000;
/** Wrong passwords and codes together that lock sign-in for the address. */
export const MAX_FAILURES = 5;
/** Sign-in codes emailed to one address. */
export const MAX_CODES = 5;

type LimitKind = "failure" | "code";

function recent(email: string, kind: LimitKind): number {
  const row = db._db
    .query("SELECT count(*) AS n FROM sign_in_events WHERE email = ? AND kind = ? AND at > ?")
    .get(email, kind, Date.now() - LIMIT_WINDOW_MS) as { n: number };
  return row.n;
}

// Written with the step (db.write), so a step that rolls back counts nothing.
function record(tx: Database, email: string, kind: LimitKind): void {
  const now = Date.now();
  tx.run("DELETE FROM sign_in_events WHERE email = ? AND at <= ?", [email, now - LIMIT_WINDOW_MS]);
  tx.run("INSERT INTO sign_in_events (email, kind, at) VALUES (?, ?, ?)", [email, kind, now]);
}

export function recentFailures(email: string): number {
  return recent(email, "failure");
}

export function recordFailure(tx: Database, email: string): void {
  record(tx, email, "failure");
}

export function clearFailures(email: string): void {
  db._db.run("DELETE FROM sign_in_events WHERE email = ? AND kind = 'failure'", [email]);
}

export function canSendCode(email: string): boolean {
  return recent(email, "code") < MAX_CODES;
}

export function recordCode(tx: Database, email: string): void {
  record(tx, email, "code");
}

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
  const row = db._db
    .query("SELECT 1 AS found FROM devices WHERE userId = ? AND deviceHash = ?")
    .get(userId, sha256(deviceId));
  return row !== null;
}

export function rememberDevice(userId: number, deviceId: string, label: string | null): void {
  const now = new Date().toISOString();
  db._db.run(
    `INSERT INTO devices (userId, deviceHash, label, createdAt, lastSeenAt) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(userId, deviceHash) DO UPDATE SET lastSeenAt = excluded.lastSeenAt`,
    [userId, sha256(deviceId), label, now, now],
  );
}

// ---------------------------------------------------------------------------
// Sign-in codes: derived from a nonce saved with the run, so the code itself is stored nowhere
// ---------------------------------------------------------------------------

export function newCodeNonce(): string {
  return crypto.randomUUID();
}

export function signInCode(nonce: string): string {
  const mac = new Bun.CryptoHasher("sha256", resolveSessionSecret(process.env))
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
