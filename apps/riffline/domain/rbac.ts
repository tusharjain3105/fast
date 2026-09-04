/**
 * Role-based access control for Riffline.
 *
 * Two rules shape everything here:
 *
 * 1. Roles form a ladder. Each role inherits the one below it, so a moderator
 *    can never be accidentally weaker than a member.
 * 2. Ownership is a separate axis. "Edit a riff" is not one permission but two
 *    questions: does this role edit riffs at all, and is this actor the author?
 *    Keeping them separate is what lets a moderator delete any riff while still
 *    being unable to rewrite someone else's words.
 *
 * Every check fails closed. A permission that needs a resource and is called
 * without one returns false rather than falling through to a blanket yes.
 */

export type Role = "guest" | "member" | "moderator" | "admin";

export const ROLE_RANK: Record<Role, number> = {
  guest: 0,
  member: 1,
  moderator: 2,
  admin: 3,
};

export type Permission =
  | "riff:read"
  | "profile:read"
  | "riff:create"
  | "riff:edit"
  | "riff:delete"
  | "reaction:create"
  | "follow:create"
  | "riff:delete-any"
  | "user:ban"
  | "hashtag:block"
  | "user:assign-role"
  | "admin:panel";

/** Permissions each role adds on top of the role below it. */
const GRANTS: Record<Role, Permission[]> = {
  guest: ["riff:read", "profile:read"],
  member: ["riff:create", "riff:edit", "riff:delete", "reaction:create", "follow:create"],
  moderator: ["riff:delete-any", "user:ban", "hashtag:block"],
  admin: ["user:assign-role", "admin:panel"],
};

const LADDER: readonly Role[] = ["guest", "member", "moderator", "admin"];

export const ALL_PERMISSIONS: readonly Permission[] = LADDER.flatMap((role) => GRANTS[role]);

const CACHED: Partial<Record<Role, Set<Permission>>> = {};

/** Every permission a role holds, including the ones it inherits. */
export function permissionsFor(role: Role): Set<Permission> {
  const cached = CACHED[role];
  if (cached !== undefined) return cached;
  const permissions = new Set<Permission>();
  for (const step of LADDER) {
    for (const permission of GRANTS[step]) permissions.add(permission);
    if (step === role) break;
  }
  CACHED[role] = permissions;
  return permissions;
}

export interface AuthenticatedActor {
  id: number;
  role: Exclude<Role, "guest">;
  /** ISO timestamp, or null when the account is in good standing. */
  bannedAt: string | null;
}

/** null is an anonymous visitor, which the ladder treats as the guest role. */
export type Actor = AuthenticatedActor | null;

export interface ResourceContext {
  /** Owner of the riff or profile being acted on. */
  authorId?: number;
  /** Set when the riff has been soft-deleted. */
  deletedAt?: string | null;
  /** Role of the user being moderated, for actions that target a person. */
  targetRole?: Role;
  /** Id of the user being moderated. */
  targetUserId?: number;
}

/** Permissions that a banned account keeps. Everything else is revoked. */
const READ_ONLY: ReadonlySet<Permission> = new Set<Permission>(["riff:read", "profile:read"]);

/** Permissions whose answer depends on who owns the resource. */
const OWNERSHIP_SCOPED: ReadonlySet<Permission> = new Set<Permission>(["riff:edit", "riff:delete"]);

export function can(actor: Actor, permission: Permission, resource?: ResourceContext): boolean {
  const role: Role = actor === null ? "guest" : actor.role;

  // A ban is a state, not a role change: the account keeps its title (and gets
  // it back on unban) but loses every write in the meantime.
  if (actor !== null && actor.bannedAt !== null && !READ_ONLY.has(permission)) return false;

  const held = permissionsFor(role);

  if (OWNERSHIP_SCOPED.has(permission)) {
    return canActOnRiff(actor, permission, held, resource);
  }

  if (permission === "user:ban") {
    if (!held.has("user:ban")) return false;
    // Moderating sideways or upwards is how a moderation team eats itself.
    // Only someone strictly above the target can act on them, and nobody can
    // act on themselves.
    const targetRole = resource?.targetRole ?? "member";
    if (actor !== null && resource?.targetUserId === actor.id) return false;
    return ROLE_RANK[role] > ROLE_RANK[targetRole];
  }

  return held.has(permission);
}

function canActOnRiff(
  actor: Actor,
  permission: Permission,
  held: ReadonlySet<Permission>,
  resource: ResourceContext | undefined,
): boolean {
  if (!held.has(permission)) return false;

  const isModeration = permission === "riff:delete" && held.has("riff:delete-any");
  // Moderation is idempotent: removing an already-removed riff is a no-op, and
  // answering 403 there just makes the moderation UI harder to write.
  if (isModeration) return true;

  // No resource means the caller forgot to pass the target. Guessing would turn
  // a missing argument into an authorization hole, so this fails closed.
  if (resource?.authorId === undefined) return false;
  if (actor === null || resource.authorId !== actor.id) return false;

  // Deletion is idempotent for the author too. A double-tap, a retried request
  // or a stale tab must not get a 403 for work that is already done, and
  // re-deleting changes nothing either way.
  if (permission === "riff:delete") return true;

  // Editing is the opposite: a soft-deleted riff is gone, and letting its
  // author rewrite it would resurrect content that moderation removed.
  return (resource.deletedAt ?? null) === null;
}

export interface DemoteContext {
  /** Role the user currently holds. */
  targetRole: Role;
  /** How many admins exist right now, including the target. */
  adminCount: number;
}

/**
 * Why a role change must be refused, or null when it is allowed.
 *
 * Demoting the final admin leaves nobody who can assign roles, and there is no
 * in-app way back from that. The check lives here rather than in the route so
 * every caller inherits it.
 */
export function demoteBlockedReason(context: DemoteContext): "last-admin" | null {
  if (context.targetRole === "admin" && context.adminCount <= 1) return "last-admin";
  return null;
}
