// ---------------------------------------------------------------------------
// Static Rendering — render: "static"
//
// The timestamp is captured at MODULE SCOPE. In a production build, this
// module executes exactly once during `fast build` and the resulting HTML
// is written to disk. Every subsequent request serves that cached file —
// new Date() never runs again until the next build.
//
// In the dev server, the first request renders and caches the HTML; every
// subsequent request returns the same cached response (same timestamp).
// ---------------------------------------------------------------------------

// Tells the dev server to cache this page after the first render.
export const renderMode = "static";

// Captured at module load time — frozen at build in production.
const BUILD_TIME = new Date();

function InfoRow({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "0.75rem 1rem",
        background: "#0f172a",
        borderRadius: "0.5rem",
        gap: "1rem",
      }}
    >
      <span style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: "500" }}>{label}</span>
      <code style={{ fontSize: "0.875rem", color: accent, fontFamily: "monospace" }}>{value}</code>
    </div>
  );
}

export default function StaticPage() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.4rem",
            padding: "0.25rem 0.75rem",
            background: "#10b98122",
            border: "1px solid #10b98166",
            borderRadius: "9999px",
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#10b981",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            marginBottom: "1rem",
          }}
        >
          Build Time
        </div>
        <h1
          style={{
            fontSize: "2rem",
            fontWeight: "700",
            margin: "0 0 0.5rem",
            letterSpacing: "-0.02em",
            color: "#f1f5f9",
          }}
        >
          Static Rendering
        </h1>
        <p style={{ margin: "0", color: "#94a3b8", lineHeight: "1.6", maxWidth: "560px" }}>
          This page is rendered once at build time. The timestamp below is stamped when{" "}
          <code
            style={{
              background: "#1e293b",
              padding: "0.1rem 0.4rem",
              borderRadius: "0.25rem",
              fontSize: "0.85em",
            }}
          >
            fast build
          </code>{" "}
          runs — not when a user visits. Refreshing the page returns the same cached HTML.
        </p>
      </div>

      <div
        style={{
          background: "#1e293b",
          borderRadius: "0.75rem",
          border: "1px solid #10b98133",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "0.75rem 1rem",
            borderBottom: "1px solid #334155",
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#64748b",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
          }}
        >
          Render Snapshot
        </div>
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <InfoRow label="Rendered at (ISO)" value={BUILD_TIME.toISOString()} accent="#10b981" />
          <InfoRow
            label="Rendered at (local)"
            value={BUILD_TIME.toLocaleString()}
            accent="#10b981"
          />
          <InfoRow label="Render mode" value="static" accent="#94a3b8" />
          <InfoRow label="Timestamp scope" value="module (build time)" accent="#94a3b8" />
        </div>
      </div>

      <div
        style={{
          padding: "1rem 1.25rem",
          background: "#10b98111",
          border: "1px solid #10b98133",
          borderRadius: "0.5rem",
          fontSize: "0.875rem",
          color: "#94a3b8",
          lineHeight: "1.6",
        }}
      >
        <strong style={{ color: "#10b981" }}>How it works:</strong> The{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          BUILD_TIME
        </code>{" "}
        constant is declared at module scope. The dev server renders this page once, caches the
        HTML, and serves the same response on every subsequent request — no SPA re-render.
        Hard-refresh the page; the timestamp above will not change. Edit this file to bust the
        cache.
      </div>
    </div>
  );
}
