// ---------------------------------------------------------------------------
// Products API Route — Dual-response GET.
//
// The same /products URL serves:
//   - Full SSR HTML (Accept: text/html) → page.tsx handles this
//   - JSON (Accept: application/json OR X-Fast-Nav: 1) → this route handler
//
// This is what enables SPA-like navigation: when a user clicks a filter
// on the PLP, Fast sends a fetch with X-Fast-Nav: 1 and receives JSON,
// updating only the product grid. No full page reload.
// ---------------------------------------------------------------------------

import { eq } from "@fast/db";

import { db } from "../../db";
import type { ProductCategory } from "../../db/schema";
import { products } from "../../db/schema";

export async function GET({ query }: { query: Record<string, string> }) {
  const category = query?.category;

  if (category && category !== "All") {
    const data = await db
      .select()
      .from(products)
      .where(eq(products.category, category as ProductCategory))
      .all();
    return { data };
  }

  const data = await db.select().from(products).all();
  return { data };
}
