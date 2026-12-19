import { hash, randomUUIDv7 } from "bun";

import realDb from "../db";

class AuthService {
  constructor(private db = realDb._db) {
    this.db = realDb._db;
  }
  async doesUserExist(email: string): Promise<boolean> {
    const row = this.db.query("SELECT id FROM users WHERE email = ?").get(email);
    return row !== null;
  }
  async getUser(email: string) {
    return this.db
      .query("SELECT id, name, email, status, passwordHash FROM users WHERE email = ?")
      .get(email) as {
      id: string;
      name: string;
      email: string;
      status: string;
      passwordHash: string;
    } | null;
  }
  async onboardUser(name: string, email: string, password: string) {
    const id = randomUUIDv7();
    const handle = `${name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")}-${id.slice(0, 6)}`;
    const passwordHash = hash(password);
    return this.db
      .query(
        "INSERT INTO users (id, name, email, handle, passwordHash, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .get(
        id,
        name.trim(),
        email.toLowerCase().trim(),
        handle,
        passwordHash,
        new Date().toISOString(),
      );
  }

  private hashToken(value: string): string {
    return new Bun.CryptoHasher("sha256").update(value).digest("hex");
  }

  async generateOtp(email: string, ttlMinutes = 10): Promise<string | null> {
    const user = await this.getUser(email);
    if (!user) return null;

    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();

    // Cryptographically secure 6-digit code (000000 - 999999)
    const array = new Uint32Array(1);
    crypto.getRandomValues(array);
    const otp = String(array[0] % 1_000_000).padStart(6, "0");

    // Scope hash with userId so identical 6-digit codes for different users don't hit UNIQUE(tokenHash)
    const tokenHash = this.hashToken(`${user.id}:otp:${otp}`);

    // Revoke any previous active OTPs for this user
    this.db
      .query(
        `UPDATE tokens
         SET revokedAt = ?
         WHERE userId = ? AND type = 'email_verification' AND revokedAt IS NULL`,
      )
      .run(now.toISOString(), user.id);

    // Store the new hashed OTP
    this.db
      .query(
        `INSERT INTO tokens (id, userId, type, tokenHash, expiresAt, createdAt)
         VALUES (?, ?, 'email_verification', ?, ?, ?)`,
      )
      .run(crypto.randomUUID(), user.id, tokenHash, expiresAt, now.toISOString());

    return otp;
  }

  async validateOtp(email: string, otp: string): Promise<boolean> {
    const user = await this.getUser(email);
    if (!user) return false;

    const now = new Date().toISOString();
    const tokenHash = this.hashToken(`${user.id}:otp:${otp.trim()}`);

    // Atomically consume the token if it matches, isn't revoked, and hasn't expired
    const consumed = this.db
      .query(
        `UPDATE tokens
         SET revokedAt = ?
         WHERE userId = ?
           AND type = 'email_verification'
           AND tokenHash = ?
           AND revokedAt IS NULL
           AND expiresAt > ?
         RETURNING id`,
      )
      .get(now, user.id, tokenHash, now);

    return Boolean(consumed);
  }
}

const authService = new AuthService(realDb._db);

export default authService;
