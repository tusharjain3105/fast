// ---------------------------------------------------------------------------
// Product Detail Page (PDP) — PPR (Partial Pre-Rendering) with <Dynamic>.
//
// Demonstrates:
// - query() with url.params.id — auto-tracks route params
// - <Dynamic> boundary — static shell is pre-rendered, the "Add to Cart"
//   button and stock status are filled at request time
// - PPR: first byte is instant (cached shell), personalized content
//   streams in without a visible loading spinner
// ---------------------------------------------------------------------------

import { compute, Dynamic, query, Show, state, url } from "@fast/core";
import { eq } from "@fast/db";

import { db } from "../../../db";
import type { Product } from "../../../db/schema";
import { products } from "../../../db/schema";
import { addToCart } from "../../../lib/cart";

export const config = { render: "ppr" };

// ─── Data Fetching ───────────────────────────────────────────────────────

async function fetchProduct(id: string): Promise<Product | null> {
  const rows = db
    .select()
    .from(products)
    .where(eq(products.id, Number(id)))
    .all();
  return rows[0] ?? null;
}

// query() auto-tracks url.params.id — when the user navigates to a
// different product, this re-fetches without any manual dependency array.
const productQuery = query((_signal) => fetchProduct(url.params?.id));

// ─── Component (runs ONCE) ───────────────────────────────────────────────

export default function ProductDetailPage() {
  const quantity = state(1);
  const addedFeedback = state(false);

  function handleAddToCart() {
    const product = productQuery.data.value;
    if (!product) return;
    addToCart(product, quantity.value);

    // Show brief "Added!" feedback
    addedFeedback.value = true;
    setTimeout(() => {
      addedFeedback.value = false;
    }, 1500);
  }

  // Derived: is the product in stock?
  const inStock = compute(() => (productQuery.data.value?.stock ?? 0) > 0);

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      {/* Breadcrumb */}
      <nav
        style={{
          marginBottom: "2rem",
          fontSize: "0.85rem",
          color: "#78716c",
          display: "flex",
          gap: "0.5rem",
        }}
      >
        <a href="/" style={{ color: "#78716c", textDecoration: "none" }}>
          Home
        </a>
        <span>/</span>
        <a href="/products" style={{ color: "#78716c", textDecoration: "none" }}>
          Shop
        </a>
        <span>/</span>
        <Show when={compute(() => productQuery.status.value === "success")}>
          <span style={{ color: "#a8a29e" }}>{productQuery.data.value?.name}</span>
        </Show>
      </nav>

      <Show
        when={compute(
          () => productQuery.status.value === "success" && productQuery.data.value !== null,
        )}
        fallback={
          <div style={{ display: "flex", gap: "3rem", flexWrap: "wrap" }}>
            <div
              style={{
                flex: "1 1 400px",
                aspectRatio: "1",
                borderRadius: "1.5rem",
                background: "#1c1917",
              }}
            />
            <div style={{ flex: "1 1 300px" }}>
              <div
                style={{
                  height: "2rem",
                  width: "60%",
                  background: "#1c1917",
                  borderRadius: "0.5rem",
                  marginBottom: "1rem",
                }}
              />
              <div
                style={{
                  height: "1.5rem",
                  width: "30%",
                  background: "#1c1917",
                  borderRadius: "0.5rem",
                  marginBottom: "2rem",
                }}
              />
              <div
                style={{
                  height: "4rem",
                  width: "100%",
                  background: "#1c1917",
                  borderRadius: "0.5rem",
                }}
              />
            </div>
          </div>
        }
      >
        <div style={{ display: "flex", gap: "3rem", flexWrap: "wrap" }}>
          {/* ── Product Image (static shell — pre-renderable) ─── */}
          <div style={{ flex: "1 1 400px", maxWidth: "600px" }}>
            <div
              style={{
                aspectRatio: "1",
                borderRadius: "1.5rem",
                overflow: "hidden",
                background: "#1c1917",
                border: "1px solid rgba(168, 162, 158, 0.08)",
              }}
            >
              <img
                src={productQuery.data.value?.image}
                alt={productQuery.data.value?.name}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                }}
              />
            </div>
          </div>

          {/* ── Product Info ─────────────────────────────────── */}
          <div style={{ flex: "1 1 300px" }}>
            {/* Category badge */}
            <span
              style={{
                display: "inline-block",
                padding: "0.25rem 0.75rem",
                borderRadius: "9999px",
                fontSize: "0.7rem",
                fontWeight: "600",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                background: "rgba(217, 119, 6, 0.15)",
                color: "#d97706",
                border: "1px solid rgba(217, 119, 6, 0.3)",
                marginBottom: "1rem",
              }}
            >
              {productQuery.data.value?.category}
            </span>

            <h1
              id="product-name"
              style={{
                fontSize: "2rem",
                fontWeight: "700",
                letterSpacing: "-0.03em",
                color: "#fafaf9",
                margin: "0 0 0.75rem",
                lineHeight: "1.2",
              }}
            >
              {productQuery.data.value?.name}
            </h1>

            <p
              style={{
                fontSize: "2rem",
                fontWeight: "700",
                color: "#f59e0b",
                margin: "0 0 1.5rem",
              }}
            >
              ${productQuery.data.value?.price.toFixed(2)}
            </p>

            <p
              style={{
                color: "#a8a29e",
                lineHeight: "1.7",
                fontSize: "0.95rem",
                margin: "0 0 2rem",
              }}
            >
              {productQuery.data.value?.description}
            </p>

            {/* ── Dynamic Boundary (PPR hole) ────────────────── */}
            {/*
              Everything inside <Dynamic> is NOT pre-rendered.
              It's filled at request time. The static shell above
              (image, name, price, description) is served from CDN.
              The stock status and cart button are server-rendered
              per request, streamed into the "hole".
            */}
            <Dynamic
              fallback={
                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  <div
                    style={{ height: "2.5rem", background: "#1c1917", borderRadius: "0.75rem" }}
                  />
                  <div style={{ height: "3rem", background: "#1c1917", borderRadius: "9999px" }} />
                </div>
              }
            >
              <div>
                {/* Stock status */}
                <div
                  id="stock-status"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    padding: "0.75rem 1rem",
                    borderRadius: "0.75rem",
                    background: inStock.value
                      ? "rgba(34, 197, 94, 0.08)"
                      : "rgba(239, 68, 68, 0.08)",
                    border: `1px solid ${inStock.value ? "rgba(34,197,94,0.2)" : "rgba(239,68,68,0.2)"}`,
                    marginBottom: "1.25rem",
                  }}
                >
                  <span
                    style={{
                      width: "8px",
                      height: "8px",
                      borderRadius: "50%",
                      background: inStock.value ? "#22c55e" : "#ef4444",
                    }}
                  />
                  <span
                    style={{
                      fontSize: "0.85rem",
                      fontWeight: "600",
                      color: inStock.value ? "#22c55e" : "#ef4444",
                    }}
                  >
                    {inStock.value
                      ? `In Stock — ${productQuery.data.value?.stock} available`
                      : "Out of Stock"}
                  </span>
                </div>

                {/* Quantity selector */}
                <Show when={inStock.value}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.75rem",
                      marginBottom: "1rem",
                    }}
                  >
                    <span style={{ fontSize: "0.85rem", color: "#a8a29e", fontWeight: "500" }}>
                      Qty:
                    </span>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        borderRadius: "0.5rem",
                        border: "1px solid rgba(168,162,158,0.15)",
                        overflow: "hidden",
                      }}
                    >
                      <button
                        type="button"
                        id="qty-decrease"
                        onClick={() => {
                          if (quantity.value > 1) quantity.value--;
                        }}
                        style={{
                          width: "36px",
                          height: "36px",
                          border: "none",
                          background: "#1c1917",
                          color: "#a8a29e",
                          fontSize: "1rem",
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        −
                      </button>
                      <span
                        id="qty-display"
                        style={{
                          width: "40px",
                          textAlign: "center",
                          fontSize: "0.9rem",
                          fontWeight: "600",
                          color: "#fafaf9",
                          background: "#0c0a09",
                        }}
                      >
                        {quantity.value}
                      </span>
                      <button
                        type="button"
                        id="qty-increase"
                        onClick={() => quantity.value++}
                        style={{
                          width: "36px",
                          height: "36px",
                          border: "none",
                          background: "#1c1917",
                          color: "#a8a29e",
                          fontSize: "1rem",
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </Show>

                {/* Add to Cart button */}
                <button
                  type="button"
                  id="add-to-cart"
                  onClick={handleAddToCart}
                  disabled={!inStock.value}
                  style={{
                    width: "100%",
                    padding: "1rem",
                    borderRadius: "9999px",
                    border: "none",
                    background: inStock.value
                      ? "linear-gradient(135deg, #d97706, #f59e0b)"
                      : "#292524",
                    color: inStock.value ? "#0c0a09" : "#57534e",
                    fontWeight: "700",
                    fontSize: "1rem",
                    cursor: inStock.value ? "pointer" : "not-allowed",
                    transition: "transform 0.2s ease, box-shadow 0.2s ease",
                    boxShadow: inStock.value ? "0 0 24px rgba(217,119,6,0.25)" : "none",
                    fontFamily: "inherit",
                  }}
                >
                  {addedFeedback.value ? "✓ Added to Cart!" : "Add to Cart"}
                </button>
              </div>
            </Dynamic>

            {/* ── Product Details Accordion ──────────────────── */}
            <div
              style={{
                marginTop: "2.5rem",
                paddingTop: "1.5rem",
                borderTop: "1px solid rgba(168,162,158,0.1)",
              }}
            >
              {[
                { label: "Material", value: "Premium quality materials" },
                { label: "Shipping", value: "Free shipping on orders over $100" },
                { label: "Returns", value: "30-day money-back guarantee" },
              ].map((detail) => (
                <div
                  key={detail.label}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    padding: "0.75rem 0",
                    borderBottom: "1px solid rgba(168,162,158,0.06)",
                    fontSize: "0.85rem",
                  }}
                >
                  <span style={{ color: "#78716c" }}>{detail.label}</span>
                  <span style={{ color: "#a8a29e", fontWeight: "500" }}>{detail.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
