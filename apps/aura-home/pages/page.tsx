// ---------------------------------------------------------------------------
// Homepage — SSR with query() for "New Arrivals".
//
// Demonstrates:
// - Module-level query() that is awaited during SSR (no client waterfall)
// - Server-rendered hero section
// - Product card grid linking to PDP
// ---------------------------------------------------------------------------

import { compute, query, Show } from "@fast/core";

import { db } from "../db";
import type { Product } from "../db/schema";
import { products } from "../db/schema";

export const config = { render: "ssr" };

// Module-level query — awaited synchronously during SSR.
// Result is inlined into the HTML so the client sees data immediately.
const newArrivals = query(async () => {
  const rows = await db.select().from(products).limit(6).all();
  return rows as Product[];
});

export { newArrivals };

export default function HomePage() {
  return (
    <div>
      {/* ── Hero Section ────────────────────────────────────────── */}
      <section
        style={{
          position: "relative",
          overflow: "hidden",
          padding: "6rem 1.5rem 5rem",
          textAlign: "center",
          background: "linear-gradient(180deg, #1c1917 0%, #0c0a09 100%)",
        }}
      >
        {/* Decorative glow */}
        <div
          style={{
            position: "absolute",
            top: "-120px",
            left: "50%",
            transform: "translateX(-50%)",
            width: "600px",
            height: "600px",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(217,119,6,0.15) 0%, transparent 70%)",
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", zIndex: "1", maxWidth: "720px", margin: "0 auto" }}>
          <p
            style={{
              fontSize: "0.8rem",
              fontWeight: "600",
              letterSpacing: "0.15em",
              textTransform: "uppercase",
              color: "#d97706",
              marginBottom: "1rem",
            }}
          >
            Curated Home Decor
          </p>
          <h1
            style={{
              fontSize: "clamp(2.5rem, 6vw, 4rem)",
              fontWeight: "700",
              letterSpacing: "-0.04em",
              lineHeight: "1.1",
              margin: "0 0 1.5rem",
              color: "#fafaf9",
            }}
          >
            Elevate Every
            <br />
            <span
              style={{
                background: "linear-gradient(135deg, #d97706, #f59e0b, #fbbf24)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              Corner of Home
            </span>
          </h1>
          <p
            style={{
              fontSize: "1.125rem",
              color: "#a8a29e",
              lineHeight: "1.7",
              marginBottom: "2rem",
            }}
          >
            Thoughtfully designed vases, lamps, and wall art that transform your space from ordinary
            to extraordinary.
          </p>
          <a
            id="hero-cta"
            href="/products"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.875rem 2rem",
              borderRadius: "9999px",
              background: "linear-gradient(135deg, #d97706, #f59e0b)",
              color: "#0c0a09",
              fontWeight: "600",
              fontSize: "0.95rem",
              textDecoration: "none",
              transition: "transform 0.2s ease, box-shadow 0.2s ease",
              boxShadow: "0 0 30px rgba(217, 119, 6, 0.3)",
            }}
          >
            Shop Collection →
          </a>
        </div>
      </section>

      {/* ── New Arrivals ────────────────────────────────────────── */}
      <section
        style={{
          maxWidth: "1280px",
          margin: "0 auto",
          padding: "4rem 1.5rem",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "2rem",
          }}
        >
          <div>
            <h2
              style={{
                fontSize: "1.75rem",
                fontWeight: "700",
                letterSpacing: "-0.03em",
                color: "#fafaf9",
                margin: "0 0 0.25rem",
              }}
            >
              New Arrivals
            </h2>
            <p style={{ margin: "0", color: "#78716c", fontSize: "0.9rem" }}>
              The latest additions to the Aura collection
            </p>
          </div>
          <a
            href="/products"
            style={{
              color: "#d97706",
              textDecoration: "none",
              fontWeight: "500",
              fontSize: "0.9rem",
            }}
          >
            View All →
          </a>
        </div>

        <Show
          when={compute(() => newArrivals.status.value === "success")}
          fallback={
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
                gap: "1.25rem",
              }}
            >
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  style={{
                    height: "360px",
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
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
              gap: "1.25rem",
            }}
          >
            {(newArrivals.data.value ?? []).map((product: Product) => (
              <a
                key={product.id}
                id={`arrival-${product.id}`}
                href={`/products/${product.id}`}
                style={{
                  display: "block",
                  textDecoration: "none",
                  color: "inherit",
                  borderRadius: "1rem",
                  overflow: "hidden",
                  background: "#1c1917",
                  border: "1px solid rgba(168, 162, 158, 0.08)",
                  transition: "border-color 0.3s ease, transform 0.3s ease",
                }}
              >
                <div
                  style={{
                    aspectRatio: "1",
                    overflow: "hidden",
                    background: "#292524",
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
                      margin: "0.35rem 0 0.25rem",
                      color: "#fafaf9",
                    }}
                  >
                    {product.name}
                  </h3>
                  <p
                    style={{
                      fontSize: "1.1rem",
                      fontWeight: "700",
                      color: "#f59e0b",
                      margin: "0",
                    }}
                  >
                    ${product.price.toFixed(2)}
                  </p>
                </div>
              </a>
            ))}
          </div>
        </Show>
      </section>

      {/* ── Category Highlights ─────────────────────────────────── */}
      <section
        style={{
          maxWidth: "1280px",
          margin: "0 auto",
          padding: "0 1.5rem 5rem",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: "1.25rem",
          }}
        >
          {[
            { name: "Vases", emoji: "🏺", desc: "Hand-crafted ceramic & glass" },
            { name: "Lamps", emoji: "💡", desc: "Sculptural ambient lighting" },
            { name: "Wall Art", emoji: "🖼️", desc: "Canvas, fiber & metalwork" },
          ].map((cat) => (
            <a
              key={cat.name}
              href={`/products?category=${encodeURIComponent(cat.name)}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "1.25rem",
                padding: "1.5rem",
                borderRadius: "1rem",
                background: "linear-gradient(135deg, #1c1917, #292524)",
                border: "1px solid rgba(168, 162, 158, 0.08)",
                textDecoration: "none",
                color: "inherit",
                transition: "border-color 0.3s ease",
              }}
            >
              <span style={{ fontSize: "2rem" }}>{cat.emoji}</span>
              <div>
                <h3
                  style={{
                    margin: "0 0 0.2rem",
                    fontSize: "1.1rem",
                    fontWeight: "600",
                    color: "#fafaf9",
                  }}
                >
                  {cat.name}
                </h3>
                <p style={{ margin: "0", fontSize: "0.85rem", color: "#78716c" }}>{cat.desc}</p>
              </div>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
