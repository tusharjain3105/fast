// ---------------------------------------------------------------------------
// Product schema — Drizzle SQLite table for the Aura Home product catalog.
// Uses the real @fast/db re-exports from drizzle-orm/sqlite-core.
// ---------------------------------------------------------------------------

import { integer, real, sqliteTable, text } from "@fast/db";

/**
 * Allowed product categories. Using a union type rather than a DB-level
 * constraint so the application layer validates; SQLite has no native enum.
 */
export type ProductCategory = "Vases" | "Lamps" | "Wall Art";

export const products = sqliteTable("products", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull(),
  price: real("price").notNull(),
  category: text("category").notNull().$type<ProductCategory>(),
  image: text("image").notNull(),
  stock: integer("stock").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Inferred row type for SELECT queries. */
export type Product = typeof products.$inferSelect;

/** Inferred insert type for INSERT/seed operations. */
export type NewProduct = typeof products.$inferInsert;
