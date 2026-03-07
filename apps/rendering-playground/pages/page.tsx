const MODES = [
  {
    href: "/rendering/static",
    title: "Static",
    color: "#10b981",
    description:
      "HTML generated once at build time. The timestamp is frozen — refreshing the page returns the same pre-built HTML.",
    badge: "Build Time",
  },
  {
    href: "/rendering/ppr",
    title: "Partial Pre-Rendering",
    color: "#8b5cf6",
    description:
      "Static shell delivered instantly from cache. Dynamic holes are filled at request time, streamed into the page.",
    badge: "Shell + Holes",
  },
  {
    href: "/rendering/isr",
    title: "Incremental Static Regen",
    color: "#f59e0b",
    description:
      "Stale-while-revalidate: cached HTML served within the revalidate window, background regen triggered on expiry.",
    badge: "Stale-While-Reval.",
  },
  {
    href: "/rendering/ssr",
    title: "Server-Side Rendering",
    color: "#3b82f6",
    description:
      "Full page rendered on every request. The timestamp is fresh on every refresh — no caching.",
    badge: "Per Request",
  },
  {
    href: "/rendering/client",
    title: "Client-Side Rendering",
    color: "#ec4899",
    description:
      "Server sends an empty shell. All content is rendered in the browser — nothing visible in the initial HTML source.",
    badge: "Browser Only",
  },
];

export default function Home() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2.5rem" }}>
      <div>
        <h1
          style={{
            fontSize: "2.5rem",
            fontWeight: "700",
            margin: "0 0 0.75rem",
            letterSpacing: "-0.03em",
            color: "#f1f5f9",
          }}
        >
          Rendering Playground
        </h1>
        <p style={{ fontSize: "1.1rem", color: "#64748b", margin: "0", lineHeight: "1.6" }}>
          Four rendering modes, side by side. Each page shows a live timestamp so you can see
          exactly when the HTML was generated.
        </p>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))",
          gap: "1.25rem",
        }}
      >
        {MODES.map((mode) => (
          <a
            key={mode.href}
            href={mode.href}
            style={{
              display: "block",
              padding: "1.5rem",
              background: "#1e293b",
              borderRadius: "0.75rem",
              border: `1px solid ${mode.color}44`,
              textDecoration: "none",
              color: "inherit",
              transition: "border-color 0.15s",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "0.75rem",
              }}
            >
              <span style={{ fontSize: "1.1rem", fontWeight: "600", color: "#f1f5f9" }}>
                {mode.title}
              </span>
              <span
                style={{
                  padding: "0.2rem 0.6rem",
                  borderRadius: "9999px",
                  fontSize: "0.7rem",
                  fontWeight: "600",
                  background: `${mode.color}22`,
                  color: mode.color,
                  border: `1px solid ${mode.color}66`,
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                }}
              >
                {mode.badge}
              </span>
            </div>
            <p style={{ margin: "0", fontSize: "0.9rem", color: "#94a3b8", lineHeight: "1.6" }}>
              {mode.description}
            </p>
          </a>
        ))}
      </div>
    </div>
  );
}
