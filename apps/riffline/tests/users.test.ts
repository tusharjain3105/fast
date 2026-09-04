import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { RiffError } from "../domain/errors";
import {
  assignRole,
  banUser,
  findUserByHandle,
  findUserById,
  MAX_HANDLE_LENGTH,
  MIN_HANDLE_LENGTH,
  MIN_PASSWORD_LENGTH,
  signIn,
  signUp,
  unbanUser,
} from "../domain/users";
import { openTestDb } from "./helpers/db";

let db: Database;

const credentials = (over: Partial<Parameters<typeof signUp>[1]> = {}) => ({
  handle: "alice",
  email: "alice@example.test",
  displayName: "Alice",
  password: "correct horse battery",
  ...over,
});

beforeEach(() => {
  db = openTestDb();
});
afterEach(() => {
  db.close();
});

describe("signUp", () => {
  it("creates an account", async () => {
    const user = await signUp(db, credentials());
    expect(user.handle).toBe("alice");
    expect(user.displayName).toBe("Alice");
    expect(user.bannedAt).toBeNull();
  });

  it("never returns the password hash", async () => {
    // The user object is serialised into SSR state and sent to the browser.
    const user = await signUp(db, credentials());
    expect(Object.keys(user)).not.toContain("passwordHash");
    expect(JSON.stringify(user)).not.toContain("$argon");
  });

  it("stores a hash, not the password", async () => {
    await signUp(db, credentials());
    const row = db.query("SELECT password_hash FROM users WHERE handle = 'alice'").get() as {
      password_hash: string;
    };
    expect(row.password_hash).not.toContain("correct horse");
    expect(row.password_hash.length).toBeGreaterThan(20);
  });

  it("makes the first account an admin", async () => {
    // Someone has to be able to assign roles, and there is no other way in.
    expect((await signUp(db, credentials())).role).toBe("admin");
  });

  it("makes every later account a member", async () => {
    await signUp(db, credentials());
    expect((await signUp(db, credentials({ handle: "bob", email: "bob@example.test" }))).role).toBe(
      "member",
    );
  });

  describe("handles", () => {
    it("rejects a handle that is already taken", async () => {
      await signUp(db, credentials());
      await expect(signUp(db, credentials({ email: "other@example.test" }))).rejects.toThrow(
        RiffError,
      );
    });

    it("rejects a handle that differs only in case", async () => {
      // "Alice" and "alice" are the same person to a reader; letting both exist
      // is an impersonation vector.
      await signUp(db, credentials());
      await expect(
        signUp(db, credentials({ handle: "ALICE", email: "other@example.test" })),
      ).rejects.toThrow(RiffError);
    });

    it("stores the handle lowercased", async () => {
      expect((await signUp(db, credentials({ handle: "Alice" }))).handle).toBe("alice");
    });

    it("rejects a handle that is too short", async () => {
      await expect(
        signUp(db, credentials({ handle: "a".repeat(MIN_HANDLE_LENGTH - 1) })),
      ).rejects.toThrow(RiffError);
    });

    it("rejects a handle that is too long", async () => {
      await expect(
        signUp(db, credentials({ handle: "a".repeat(MAX_HANDLE_LENGTH + 1) })),
      ).rejects.toThrow(RiffError);
    });

    it("rejects a handle with characters that would break a profile URL", async () => {
      for (const handle of ["ali ce", "ali/ce", "ali.ce", "ali#ce", "ali?ce"]) {
        await expect(signUp(db, credentials({ handle }))).rejects.toThrow(RiffError);
      }
    });

    it("accepts underscores and digits", async () => {
      expect((await signUp(db, credentials({ handle: "a_1_b" }))).handle).toBe("a_1_b");
    });
  });

  describe("emails", () => {
    it("rejects an email that is already registered", async () => {
      await signUp(db, credentials());
      await expect(signUp(db, credentials({ handle: "bob" }))).rejects.toThrow(RiffError);
    });

    it("rejects an email that differs only in case", async () => {
      await signUp(db, credentials());
      await expect(
        signUp(db, credentials({ handle: "bob", email: "ALICE@example.test" })),
      ).rejects.toThrow(RiffError);
    });

    it("rejects something that is not an email", async () => {
      await expect(signUp(db, credentials({ email: "not-an-email" }))).rejects.toThrow(RiffError);
    });
  });

  describe("passwords", () => {
    it("rejects a password below the minimum length", async () => {
      await expect(
        signUp(db, credentials({ password: "a".repeat(MIN_PASSWORD_LENGTH - 1) })),
      ).rejects.toThrow(RiffError);
    });

    it("accepts a long passphrase without truncating it", async () => {
      // Some hashes silently cut at 72 bytes, which makes every password with
      // the same first 72 characters equivalent.
      const password = `${"a".repeat(80)}TAIL`;
      await signUp(db, credentials({ password }));
      expect(await signIn(db, { identifier: "alice", password })).not.toBeNull();
      expect(await signIn(db, { identifier: "alice", password: "a".repeat(80) })).toBeNull();
    });
  });
});

describe("signIn", () => {
  beforeEach(async () => {
    await signUp(db, credentials());
  });

  it("accepts the right password", async () => {
    const user = await signIn(db, { identifier: "alice", password: "correct horse battery" });
    expect(user?.handle).toBe("alice");
  });

  it("accepts an email as the identifier", async () => {
    const user = await signIn(db, {
      identifier: "alice@example.test",
      password: "correct horse battery",
    });
    expect(user?.handle).toBe("alice");
  });

  it("matches the identifier case-insensitively", async () => {
    expect(
      await signIn(db, { identifier: "ALICE", password: "correct horse battery" }),
    ).not.toBeNull();
  });

  it("rejects the wrong password", async () => {
    expect(await signIn(db, { identifier: "alice", password: "wrong" })).toBeNull();
  });

  it("rejects an unknown account", async () => {
    expect(await signIn(db, { identifier: "nobody", password: "whatever" })).toBeNull();
  });

  it("gives the same answer for a wrong password and an unknown account", async () => {
    // Both return null with no distinguishing error, so the response cannot be
    // used to check whether a handle is registered.
    const unknown = await signIn(db, { identifier: "nobody", password: "correct horse battery" });
    const wrong = await signIn(db, { identifier: "alice", password: "nope" });
    expect(unknown).toBe(wrong);
  });

  it("lets a banned account sign in, read-only", async () => {
    // The ban is enforced by permissions. Blocking sign-in would also hide the
    // notice explaining what happened.
    banUser(db, 1);
    const user = await signIn(db, { identifier: "alice", password: "correct horse battery" });
    expect(user?.bannedAt).not.toBeNull();
  });
});

describe("lookups", () => {
  it("finds a user by handle, case-insensitively", async () => {
    await signUp(db, credentials());
    expect(findUserByHandle(db, "ALICE")?.handle).toBe("alice");
  });

  it("returns null for a handle nobody has", () => {
    expect(findUserByHandle(db, "nobody")).toBeNull();
  });

  it("returns null for an id nobody has", () => {
    expect(findUserById(db, 999)).toBeNull();
  });
});

describe("assignRole", () => {
  let admin: number;
  let member: number;

  beforeEach(async () => {
    admin = (await signUp(db, credentials())).id;
    member = (await signUp(db, credentials({ handle: "bob", email: "bob@example.test" }))).id;
  });

  it("lets an admin promote a member", () => {
    assignRole(db, { actorId: admin, targetId: member, role: "moderator" });
    expect(findUserById(db, member)?.role).toBe("moderator");
  });

  it("refuses when the actor is not an admin", () => {
    expect(() => assignRole(db, { actorId: member, targetId: admin, role: "member" })).toThrow(
      RiffError,
    );
  });

  it("refuses to demote the last admin", () => {
    expect(() => assignRole(db, { actorId: admin, targetId: admin, role: "member" })).toThrow(
      /last admin/i,
    );
  });

  it("allows demoting an admin once a second one exists", () => {
    assignRole(db, { actorId: admin, targetId: member, role: "admin" });
    assignRole(db, { actorId: member, targetId: admin, role: "member" });
    expect(findUserById(db, admin)?.role).toBe("member");
  });

  it("refuses a role that is not in the ladder", () => {
    expect(() =>
      assignRole(db, { actorId: admin, targetId: member, role: "superuser" as "member" }),
    ).toThrow(RiffError);
  });

  it("refuses to assign the guest role, which is not a stored role", () => {
    expect(() =>
      assignRole(db, { actorId: admin, targetId: member, role: "guest" as "member" }),
    ).toThrow(RiffError);
  });
});

describe("banUser", () => {
  it("stamps banned_at", async () => {
    const user = await signUp(db, credentials());
    expect(banUser(db, user.id)).toBe(true);
    expect(findUserById(db, user.id)?.bannedAt).not.toBeNull();
  });

  it("keeps the first ban time on a repeat ban", async () => {
    const user = await signUp(db, credentials());
    banUser(db, user.id);
    const first = findUserById(db, user.id)?.bannedAt;
    banUser(db, user.id);
    expect(findUserById(db, user.id)?.bannedAt).toBe(first!);
  });

  it("clears the ban on unban and restores the original role", async () => {
    const user = await signUp(db, credentials());
    db.run("UPDATE users SET role = 'moderator' WHERE id = ?", [user.id]);
    banUser(db, user.id);
    unbanUser(db, user.id);
    const after = findUserById(db, user.id);
    expect(after?.bannedAt).toBeNull();
    expect(after?.role).toBe("moderator");
  });

  it("reports false for an account that does not exist", () => {
    expect(banUser(db, 999)).toBe(false);
  });
});
