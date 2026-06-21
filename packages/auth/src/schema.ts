import type { ColumnDef } from "@fast/core/server";
import { blob, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Auth table schema — matches Better Auth's expected model structure.
//
// Better Auth's drizzle adapter maps its internal model names (user, session,
// account, verification) to these table definitions via the schema object
// passed to drizzleAdapter().
// ---------------------------------------------------------------------------

// Base user columns, shared by the static schema and the custom-field builder.
const baseUserColumns = {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
};

export const user = sqliteTable("user", baseUserColumns);

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
});

/** All auth tables in one object — pass to drizzleAdapter({ schema: authSchema }). */
export const authSchema = { user, session, account, verification };

/** Maps a Fast ColumnDef to its drizzle sqlite column builder (column name = field key). */
// oxlint-disable-next-line typescript/no-explicit-any -- drizzle column builder union is large
function columnDefToDrizzle(name: string, def: ColumnDef): any {
  switch (def.type) {
    case "integer":
      return applyModifiers(integer(name), def);
    case "real":
      return applyModifiers(real(name), def);
    case "blob":
      return applyModifiers(blob(name), def);
    default:
      return applyModifiers(text(name), def);
  }
}

// oxlint-disable-next-line typescript/no-explicit-any -- chained drizzle builder
function applyModifiers(col: any, def: ColumnDef): any {
  let built = col;
  if (def.notNull) built = built.notNull();
  if (def.unique) built = built.unique();
  return built;
}

/**
 * Builds an auth schema whose `user` table includes custom columns (PRD-23
 * user-model extension). Returns the static schema when no fields are given.
 */
export function buildAuthSchema(customFields?: Record<string, ColumnDef>) {
  if (!customFields || Object.keys(customFields).length === 0) return authSchema;

  // oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous drizzle columns
  const extra: Record<string, any> = {};
  for (const [name, def] of Object.entries(customFields)) {
    extra[name] = columnDefToDrizzle(name, def);
  }

  return {
    user: sqliteTable("user", { ...baseUserColumns, ...extra }),
    session,
    account,
    verification,
  };
}
