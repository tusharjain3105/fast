import db from "../../db";

export type Role = "passenger" | "operator" | "admin";

export interface Account {
  id: number;
  mobile: string;
  email: string | null;
  name: string;
  role: Role;
  zone: string | null;
  sessionsValidAfter: number;
}

const COLUMNS = "id, mobile, email, name, role, zone, sessions_valid_after AS sessionsValidAfter";

/** "+91XXXXXXXXXX" for an Indian mobile number in any common spelling, else null. */
export function normaliseMobile(input: string): string | null {
  const digits = input.replace(/[^\d]/g, "");
  const local =
    digits.length === 12 && digits.startsWith("91")
      ? digits.slice(2)
      : digits.length === 11 && digits.startsWith("0")
        ? digits.slice(1)
        : digits;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

function normaliseEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** The canonical identifier for a mobile number or an email, or null when it is neither. */
export function normaliseIdentifier(input: string): string | null {
  return normaliseMobile(input) ?? normaliseEmail(input);
}

export function findAccount(identifier: string): Account | null {
  const key = normaliseIdentifier(identifier);
  if (key === null) return null;
  return db._db
    .query(`SELECT ${COLUMNS} FROM users WHERE mobile = ?1 OR email = ?1`)
    .get(key) as Account | null;
}

export function accountById(id: number): Account | null {
  return db._db.query(`SELECT ${COLUMNS} FROM users WHERE id = ?`).get(id) as Account | null;
}

export async function createAccount(input: {
  mobile: string;
  name: string;
  /** A plain password, or `passwordHash` from Bun.password.hash. */
  password?: string;
  passwordHash?: string;
  email?: string;
  role?: Role;
  zone?: string;
}): Promise<Account | null> {
  const mobile = normaliseMobile(input.mobile);
  if (mobile === null) return null;
  const email = input.email === undefined ? null : normaliseEmail(input.email);
  const hash = input.passwordHash ?? (await Bun.password.hash(input.password ?? ""));
  try {
    const row = db._db
      .query(
        `INSERT INTO users (mobile, email, name, password_hash, role, zone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(
        mobile,
        email,
        input.name.trim(),
        hash,
        input.role ?? "passenger",
        input.zone ?? null,
        new Date().toISOString(),
      ) as {
      id: number;
    };
    return accountById(row.id);
  } catch (error) {
    // The UNIQUE constraint is the race-free check that the mobile or email is free.
    if (error instanceof Error && /UNIQUE/.test(error.message)) return null;
    throw error;
  }
}

export async function checkPassword(id: number, password: string): Promise<boolean> {
  const row = db._db.query("SELECT password_hash AS hash FROM users WHERE id = ?").get(id) as {
    hash: string;
  } | null;
  if (row === null) return false;
  return Bun.password.verify(password, row.hash);
}
