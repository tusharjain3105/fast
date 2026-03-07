// ---------------------------------------------------------------------------
// Server-Side Rendering (SSR) — render: "ssr"
//
// The timestamp is captured inside the component function, so it is fresh
// on every single request. No caching — every page load calls renderToString()
// and produces a brand-new HTML response.
// ---------------------------------------------------------------------------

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

export default function SSRPage() {
  // Inside the component body = evaluated on every SSR call.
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
            background: "#3b82f622",
            border: "1px solid #3b82f666",
            borderRadius: "9999px",
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#3b82f6",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            marginBottom: "1rem",
          }}
        >
          Per Request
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
          Server-Side Rendering
        </h1>
        <p style={{ margin: "0", color: "#94a3b8", lineHeight: "1.6", maxWidth: "560px" }}>
          Every request triggers a fresh{" "}
          <code
            style={{
              background: "#1e293b",
              padding: "0.1rem 0.4rem",
              borderRadius: "0.25rem",
              fontSize: "0.85em",
            }}
          >
            renderToString()
          </code>{" "}
          call. The timestamp changes on every page load — there is no cache between the server and
          the client.
        </p>
      </div>

      <div
        style={{
          background: "#1e293b",
          borderRadius: "0.75rem",
          border: "1px solid #3b82f633",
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
          Live Render Snapshot
        </div>
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <InfoRow label="Rendered at (ISO)" value={renderTime.toISOString()} accent="#3b82f6" />
          <InfoRow
            label="Rendered at (local)"
            value={renderTime.toLocaleString()}
            accent="#3b82f6"
          />
          <InfoRow
            label="Milliseconds (unique per request)"
            value={renderTime.getTime().toString()}
            accent="#3b82f6"
          />
          <InfoRow label="Render mode" value="ssr" accent="#94a3b8" />
          <InfoRow label="Timestamp scope" value="component body (request time)" accent="#94a3b8" />
        </div>
      </div>

      <div
        style={{
          padding: "1rem 1.25rem",
          background: "#3b82f611",
          border: "1px solid #3b82f633",
          borderRadius: "0.5rem",
          fontSize: "0.875rem",
          color: "#94a3b8",
          lineHeight: "1.6",
        }}
      >
        <strong style={{ color: "#3b82f6" }}>How to verify:</strong> Hard-refresh this page
        (Cmd/Ctrl + Shift + R). The millisecond value above will be different on every load,
        confirming the HTML was generated fresh from the server.
      </div>
    </div>
  );
}
