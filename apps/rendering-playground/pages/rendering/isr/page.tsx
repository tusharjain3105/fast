// ---------------------------------------------------------------------------
// Incremental Static Regeneration (ISR) — render: "isr"
//
// Stale-while-revalidate: the first request renders and caches the page.
// Subsequent requests within the `revalidate` window are served from cache.
// Once the window expires, the NEXT request gets the stale (cached) HTML
// immediately while a background job regenerates the cache for future hits.
//
// This is identical to Next.js ISR behaviour:
//   - Cache miss  → render fresh, cache result.
//   - Cache hit   → serve cached HTML (within window).
//   - Stale       → serve cached HTML + kick off background regen.
// ---------------------------------------------------------------------------

// Tells the dev server to use ISR rendering for this page.
export const renderMode = "isr";

// Revalidate window in seconds.
// After this many seconds the cached entry is considered stale and a
// background re-render is triggered on the next incoming request.
export const revalidate = 10;

// Captured inside the component — changes every time the page is re-rendered.
// Within the revalidate window you will see the same timestamp;
// after the window expires + one more request, it updates.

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

export default function ISRPage() {
  const renderTime = new Date();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.4rem",
            padding: "0.25rem 0.75rem",
            background: "#f59e0b22",
            border: "1px solid #f59e0b66",
            borderRadius: "9999px",
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#f59e0b",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            marginBottom: "1rem",
          }}
        >
          Stale-While-Revalidate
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
          Incremental Static Regeneration
        </h1>
        <p style={{ margin: "0", color: "#94a3b8", lineHeight: "1.6", maxWidth: "560px" }}>
          Pages are cached after the first render. Requests within the{" "}
          <code
            style={{
              background: "#1e293b",
              padding: "0.1rem 0.4rem",
              borderRadius: "0.25rem",
              fontSize: "0.85em",
            }}
          >
            revalidate
          </code>{" "}
          window are served from cache. After expiry, the next request gets stale HTML immediately
          while a background job regenerates the cache.
        </p>
      </div>

      {/* ---- Render info ---- */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "0.75rem",
          border: "1px solid #f59e0b33",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "0.75rem 1rem",
            borderBottom: "1px solid #334155",
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
          }}
        >
          <span
            style={{
              width: "0.5rem",
              height: "0.5rem",
              borderRadius: "50%",
              background: "#f59e0b",
              display: "inline-block",
            }}
          />
          <span
            style={{
              fontSize: "0.75rem",
              fontWeight: "600",
              color: "#64748b",
              letterSpacing: "0.05em",
              textTransform: "uppercase",
            }}
          >
            Cached Render
          </span>
        </div>
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <InfoRow
            label="Page rendered at (ISO)"
            value={renderTime.toISOString()}
            accent="#f59e0b"
          />
          <InfoRow label="Revalidate window" value={`${revalidate}s`} accent="#94a3b8" />
          <InfoRow label="Strategy" value="stale-while-revalidate" accent="#94a3b8" />
        </div>
      </div>

      {/* ---- Behaviour explanation ---- */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "0.75rem",
        }}
      >
        {(
          [
            {
              icon: "1",
              title: "Cache miss (first request)",
              desc: "Page renders fresh. Result stored with current timestamp.",
              color: "#10b981",
            },
            {
              icon: "2",
              title: `Cache hit (within ${revalidate}s)`,
              desc: "Cached HTML returned immediately. No render triggered.",
              color: "#38bdf8",
            },
            {
              icon: "3",
              title: `Stale (after ${revalidate}s)`,
              desc: "Stale HTML returned immediately. Background regen fires — next request gets fresh cache.",
              color: "#f59e0b",
            },
          ] as { icon: string; title: string; desc: string; color: string }[]
        ).map(({ icon, title, desc, color }) => (
          <div
            style={{
              display: "flex",
              gap: "1rem",
              padding: "1rem",
              background: "#1e293b",
              borderRadius: "0.75rem",
              border: `1px solid ${color}33`,
              alignItems: "flex-start",
            }}
          >
            <div
              style={{
                width: "1.75rem",
                height: "1.75rem",
                borderRadius: "50%",
                background: `${color}22`,
                border: `1px solid ${color}66`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.75rem",
                fontWeight: "700",
                color,
                flexShrink: "0",
              }}
            >
              {icon}
            </div>
            <div>
              <div
                style={{
                  fontSize: "0.875rem",
                  fontWeight: "600",
                  color: "#f1f5f9",
                  marginBottom: "0.25rem",
                }}
              >
                {title}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#94a3b8", lineHeight: "1.5" }}>{desc}</div>
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          padding: "1rem 1.25rem",
          background: "#f59e0b11",
          border: "1px solid #f59e0b33",
          borderRadius: "0.5rem",
          fontSize: "0.875rem",
          color: "#94a3b8",
          lineHeight: "1.6",
        }}
      >
        <strong style={{ color: "#f59e0b" }}>Try it:</strong> Refresh within {revalidate}s — the
        timestamp stays the same (cache hit). Wait {revalidate}s and refresh twice — the first
        refresh returns stale content, the second shows the freshly regenerated timestamp.
      </div>
    </div>
  );
}
