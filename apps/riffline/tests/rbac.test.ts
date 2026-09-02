import { describe, expect, it } from "bun:test";

import {
  ALL_PERMISSIONS,
  can,
  type Actor,
  demoteBlockedReason,
  permissionsFor,
  ROLE_RANK,
} from "../domain/rbac";

const guest: Actor = null;
const member = (id = 1, over: Partial<NonNullable<Actor>> = {}): Actor => ({
  id,
  role: "member",
  bannedAt: null,
  ...over,
});
const moderator = (id = 2): Actor => ({ id, role: "moderator", bannedAt: null });
const admin = (id = 3): Actor => ({ id, role: "admin", bannedAt: null });

describe("permissionsFor", () => {
  it("gives a guest read access and nothing else", () => {
    expect(permissionsFor("guest")).toEqual(new Set(["riff:read", "profile:read"]));
  });

  it("makes each role a superset of the one below it", () => {
    // Roles are a ladder, not a grab-bag: a moderator who cannot do something a
    // member can would be a permissions bug that is very hard to spot in review.
    const order = ["guest", "member", "moderator", "admin"] as const;
    for (let i = 1; i < order.length; i++) {
      const lower = permissionsFor(order[i - 1]!);
      const higher = permissionsFor(order[i]!);
      for (const permission of lower) {
        expect(higher.has(permission)).toBe(true);
      }
    }
  });

  it("ranks roles in ascending authority", () => {
    expect(ROLE_RANK.guest).toBeLessThan(ROLE_RANK.member);
    expect(ROLE_RANK.member).toBeLessThan(ROLE_RANK.moderator);
    expect(ROLE_RANK.moderator).toBeLessThan(ROLE_RANK.admin);
  });

  it("grants an admin every declared permission", () => {
    expect(permissionsFor("admin")).toEqual(new Set(ALL_PERMISSIONS));
  });
});

describe("can - anonymous visitors", () => {
  it("lets a guest read riffs and profiles", () => {
    expect(can(guest, "riff:read")).toBe(true);
    expect(can(guest, "profile:read")).toBe(true);
  });

  it("stops a guest from writing anything", () => {
    expect(can(guest, "riff:create")).toBe(false);
    expect(can(guest, "reaction:create")).toBe(false);
    expect(can(guest, "follow:create")).toBe(false);
  });
});

describe("can - ownership", () => {
  it("lets an author edit and delete their own riff", () => {
    expect(can(member(7), "riff:edit", { authorId: 7 })).toBe(true);
    expect(can(member(7), "riff:delete", { authorId: 7 })).toBe(true);
  });

  it("stops a member from editing someone else's riff", () => {
    expect(can(member(7), "riff:edit", { authorId: 8 })).toBe(false);
    expect(can(member(7), "riff:delete", { authorId: 8 })).toBe(false);
  });

  it("lets a moderator delete anyone's riff but not edit it", () => {
    // Moderation removes content; it does not put words in someone's mouth.
    expect(can(moderator(), "riff:delete", { authorId: 99 })).toBe(true);
    expect(can(moderator(), "riff:edit", { authorId: 99 })).toBe(false);
  });

  it("refuses an ownership-scoped check when no resource is supplied", () => {
    // Calling can(actor, 'riff:edit') with no target must not read as a blanket
    // yes. Failing closed here is what keeps a forgotten argument from becoming
    // an authorization hole.
    expect(can(member(7), "riff:edit")).toBe(false);
  });

  it("lets an author re-delete their own already-deleted riff", () => {
    // DELETE has to be repeatable: a double-tap, a retried request or a stale
    // tab must not answer 403 for work that is already done. This case was
    // unspecified until the API probe hit it, and it fell through to deny.
    //
    // Distinct from the edit rule directly below: re-deleting changes nothing,
    // whereas editing a removed riff would put it back.
    expect(
      can(member(7), "riff:delete", { authorId: 7, deletedAt: "2026-08-01T00:00:00.000Z" }),
    ).toBe(true);
  });

  it("still refuses a non-author deleting a deleted riff", () => {
    expect(
      can(member(8), "riff:delete", { authorId: 7, deletedAt: "2026-08-01T00:00:00.000Z" }),
    ).toBe(false);
  });

  it("treats a deleted riff as uneditable even by its author", () => {
    expect(
      can(member(7), "riff:edit", { authorId: 7, deletedAt: "2026-08-01T00:00:00.000Z" }),
    ).toBe(false);
  });

  it("still lets a moderator delete an already-deleted riff", () => {
    // Idempotent moderation: re-deleting is a no-op, not a 403.
    expect(
      can(moderator(), "riff:delete", { authorId: 7, deletedAt: "2026-08-01T00:00:00.000Z" }),
    ).toBe(true);
  });
});

describe("can - banned users", () => {
  const banned = member(7, { bannedAt: "2026-08-01T00:00:00.000Z" });

  it("keeps read access for a banned user", () => {
    expect(can(banned, "riff:read")).toBe(true);
  });

  it("revokes every write for a banned user, including on their own riffs", () => {
    expect(can(banned, "riff:create")).toBe(false);
    expect(can(banned, "riff:edit", { authorId: 7 })).toBe(false);
    expect(can(banned, "riff:delete", { authorId: 7 })).toBe(false);
    expect(can(banned, "reaction:create")).toBe(false);
    expect(can(banned, "follow:create")).toBe(false);
  });

  it("revokes moderation powers from a banned moderator", () => {
    const bannedMod: Actor = { id: 2, role: "moderator", bannedAt: "2026-08-01T00:00:00.000Z" };
    expect(can(bannedMod, "riff:delete", { authorId: 99 })).toBe(false);
    expect(can(bannedMod, "user:ban")).toBe(false);
  });
});

describe("can - role administration", () => {
  it("lets an admin assign roles", () => {
    expect(can(admin(), "user:assign-role")).toBe(true);
  });

  it("stops a moderator from assigning roles", () => {
    // Otherwise any moderator can promote themselves to admin.
    expect(can(moderator(), "user:assign-role")).toBe(false);
  });

  it("lets a moderator ban a member", () => {
    expect(can(moderator(), "user:ban", { targetRole: "member" })).toBe(true);
  });

  it("stops a moderator from banning a peer or an admin", () => {
    expect(can(moderator(), "user:ban", { targetRole: "moderator" })).toBe(false);
    expect(can(moderator(), "user:ban", { targetRole: "admin" })).toBe(false);
  });

  it("stops anyone from banning themselves", () => {
    expect(can(moderator(2), "user:ban", { targetRole: "member", targetUserId: 2 })).toBe(false);
  });
});

describe("demoteBlockedReason", () => {
  it("refuses to demote the last remaining admin", () => {
    // Losing the last admin locks everyone out of role administration with no
    // in-app way back, so this is refused at the domain layer rather than left
    // to whichever route happens to remember the check.
    expect(demoteBlockedReason({ targetRole: "admin", adminCount: 1 })).toBe("last-admin");
  });

  it("allows demoting an admin while another remains", () => {
    expect(demoteBlockedReason({ targetRole: "admin", adminCount: 2 })).toBeNull();
  });

  it("does not block demoting a non-admin regardless of admin count", () => {
    expect(demoteBlockedReason({ targetRole: "moderator", adminCount: 1 })).toBeNull();
  });
});
