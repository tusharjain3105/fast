import { compute, For, query, Show, url } from "@fast/core";
import { eq } from "@fast/db";

import { db } from "../../db";
import type { Product, ProductCategory } from "../../db/schema";
import { products } from "../../db/schema";

export const config = { render: "ssr" };

const CATEGORIES: Array<ProductCategory | "All"> = ["All", "Vases", "Lamps", "Wall Art"];

async function fetchProducts(_signal: AbortSignal, category?: string): Promise<Product[]> {
  if (category && category !== "All") {
    return db
      .select()
      .from(products)
      .where(eq(products.category, category as ProductCategory))
      .all();
  }
  return db.select().from(products).all();
}

// Module-level query — created once, but _ssrPromise is fresh each server import.
// On the client, _run() re-fetches whenever url.query.category changes.
const productsQuery = query((signal) => fetchProducts(signal, url.query?.category));

export { productsQuery };

const activeCategory = compute<ProductCategory | "All">(
  () => (url.query?.category as ProductCategory) ?? "All",
);

export default function ProductListingPage() {
  function handleFilter(category: ProductCategory | "All") {
    if (category === "All") {
      url.href = "/products";
    } else {
      url.href = `/products?category=${encodeURIComponent(category)}`;
    }
  }

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      {/* ── Page Header ─────────────────────────────────────────── */}
      <div style={{ marginBottom: "2rem" }}>
        <h1
          style={{
            fontSize: "2rem",
            fontWeight: "700",
            letterSpacing: "-0.03em",
            color: "#fafaf9",
            margin: "0 0 0.5rem",
          }}
        >
          Shop Collection
        </h1>
        <p style={{ margin: "0", color: "#78716c", fontSize: "0.95rem" }}>
          Browse our curated selection of home decor pieces.
        </p>
      </div>

      {/* ── Category Filters ────────────────────────────────────── */}
      <div
        id="category-filters"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginBottom: "2.5rem",
          padding: "0.75rem",
          borderRadius: "0.75rem",
          background: "#1c1917",
          border: "1px solid rgba(168, 162, 158, 0.08)",
        }}
      >
        {CATEGORIES.map((cat) => {
          const btnStyle = compute(
            () =>
              `padding:0.5rem 1.25rem;border-radius:9999px;border:1px solid;font-size:0.85rem;font-weight:600;cursor:pointer;transition:all 0.2s ease;font-family:inherit;` +
              (activeCategory.value === cat
                ? "border-color:#d97706;background:linear-gradient(135deg,rgba(217,119,6,0.2),rgba(245,158,11,0.1));color:#fbbf24;"
                : "border-color:rgba(168,162,158,0.15);background:transparent;color:#a8a29e;"),
          );
          return (
            <button
              key={cat}
              type="button"
              id={`filter-${cat.toLowerCase().replace(/\s/g, "-")}`}
              onClick={() => handleFilter(cat)}
              style={btnStyle}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* ── Product Grid ────────────────────────────────────────── */}
      <Show
        when={compute(() => productsQuery.status.value === "success")}
        fallback={
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
              gap: "1.25rem",
            }}
          >
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                style={{
                  height: "380px",
                  borderRadius: "1rem",
                  background: "#1c1917",
                  animation: "pulse 2s ease-in-out infinite",
                }}
              />
            ))}
          </div>
        }
      >
        <div
          id="product-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: "1.25rem",
          }}
        >
          <For each={compute(() => productsQuery.data.value ?? [])}>
            {(product: Product) => (
              <a
                key={product.id}
                id={`product-card-${product.id}`}
                href={`/products/${product.id}`}
                style={{
                  display: "block",
                  textDecoration: "none",
                  color: "inherit",
                  borderRadius: "1rem",
                  overflow: "hidden",
                  background: "#1c1917",
                  border: "1px solid rgba(168, 162, 158, 0.06)",
                  transition: "border-color 0.3s ease, transform 0.2s ease",
                }}
              >
                <div
                  style={{
                    aspectRatio: "1",
                    overflow: "hidden",
                    background: "#292524",
                    position: "relative",
                  }}
                >
                  <img
                    src={product.image}
                    alt={product.name}
                    loading="lazy"
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      transition: "transform 0.4s ease",
                    }}
                  />
                  {product.stock <= 5 && (
                    <span
                      style={{
                        position: "absolute",
                        top: "0.75rem",
                        right: "0.75rem",
                        padding: "0.2rem 0.6rem",
                        borderRadius: "9999px",
                        fontSize: "0.65rem",
                        fontWeight: "700",
                        background: "rgba(239, 68, 68, 0.9)",
                        color: "#fff",
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                      }}
                    >
                      Low Stock
                    </span>
                  )}
                </div>
                <div style={{ padding: "1rem 1.25rem" }}>
                  <span
                    style={{
                      fontSize: "0.7rem",
                      fontWeight: "600",
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "#d97706",
                    }}
                  >
                    {product.category}
                  </span>
                  <h3
                    style={{
                      fontSize: "1rem",
                      fontWeight: "600",
                      margin: "0.35rem 0 0.5rem",
                      color: "#fafaf9",
                      lineHeight: "1.3",
                    }}
                  >
                    {product.name}
                  </h3>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <p
                      style={{
                        fontSize: "1.15rem",
                        fontWeight: "700",
                        color: "#f59e0b",
                        margin: "0",
                      }}
                    >
                      ${product.price.toFixed(2)}
                    </p>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: product.stock > 10 ? "#22c55e" : "#f59e0b",
                        fontWeight: "500",
                      }}
                    >
                      {product.stock > 10 ? "In Stock" : `Only ${product.stock} left`}
                    </span>
                  </div>
                </div>
              </a>
            )}
          </For>
        </div>
      </Show>

      {/* ── Empty State ─────────────────────────────────────────── */}
      <Show
        when={compute(
          () =>
            productsQuery.status.value === "success" &&
            (productsQuery.data.value?.length ?? 0) === 0,
        )}
      >
        <div style={{ textAlign: "center", padding: "4rem 1rem", color: "#78716c" }}>
          <p style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🏺</p>
          <p style={{ fontSize: "1rem" }}>No products found in this category.</p>
          <button
            type="button"
            onClick={() => handleFilter("All")}
            style={{
              marginTop: "1rem",
              padding: "0.5rem 1.5rem",
              borderRadius: "9999px",
              border: "1px solid #d97706",
              background: "transparent",
              color: "#d97706",
              fontWeight: "600",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            View All Products
          </button>
        </div>
      </Show>
    </div>
  );
}
