// ---------------------------------------------------------------------------
// Client-Side Rendering — no SSR
//
// The server delivers an empty shell. All content is rendered in the browser
// after the JS bundle executes.
//
// typeof document === "undefined" is true in Bun's SSR environment (no DOM).
// The server returns a lightweight placeholder; the client replaces it with
// reactive content once the SPA boots.
// ---------------------------------------------------------------------------

import { state } from "@fast/core";

export default function ClientPage() {
  // Guard: during SSR (Bun environment), document is undefined.
  // Return a semantically-empty placeholder — no content in the HTML source.
  if (typeof document === "undefined") {
    return (
      <div
        id="client-only-root"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "2rem",
        }}
      >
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
            Browser Only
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
            Client-Side Rendering
          </h1>
          <p
            style={{
              margin: "0 0 1.5rem",
              color: "#94a3b8",
              lineHeight: "1.6",
              maxWidth: "560px",
            }}
          >
            This section is intentionally empty in the server HTML. View the page source (Cmd/Ctrl +
            U) to confirm — the dynamic content below will not appear there.
          </p>
        </div>

        {/* Server placeholder — content intentionally absent */}
        <div
          style={{
            background: "#1e293b",
            borderRadius: "0.75rem",
            border: "1px dashed #f59e0b44",
            padding: "2rem",
            textAlign: "center",
            color: "#475569",
            fontSize: "0.875rem",
          }}
        >
          [No server-rendered content — JavaScript has not run yet]
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Client branch — runs only in the browser after the SPA mounts.
  // ---------------------------------------------------------------------------
  const clientTime = state(new Date().toISOString());
  const refreshCount = state(0);

  function refresh() {
    clientTime.value = new Date().toISOString();
    refreshCount.value = refreshCount.value + 1;
  }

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
          Browser Only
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
          Client-Side Rendering
        </h1>
        <p style={{ margin: "0", color: "#94a3b8", lineHeight: "1.6", maxWidth: "560px" }}>
          This content was not in the server HTML — it was rendered entirely in your browser. Check
          the page source (Cmd/Ctrl + U) to confirm the placeholder is all the server sent.
        </p>
      </div>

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
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#64748b",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
          }}
        >
          Client Render State
        </div>
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0.75rem 1rem",
              background: "#0f172a",
              borderRadius: "0.5rem",
            }}
          >
            <span style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: "500" }}>
              Last refreshed at
            </span>
            <code style={{ fontSize: "0.875rem", color: "#f59e0b", fontFamily: "monospace" }}>
              {clientTime}
            </code>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0.75rem 1rem",
              background: "#0f172a",
              borderRadius: "0.5rem",
            }}
          >
            <span style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: "500" }}>
              Refresh count
            </span>
            <code style={{ fontSize: "0.875rem", color: "#94a3b8", fontFamily: "monospace" }}>
              {refreshCount}
            </code>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0.75rem 1rem",
              background: "#0f172a",
              borderRadius: "0.5rem",
            }}
          >
            <span style={{ fontSize: "0.8rem", color: "#64748b", fontWeight: "500" }}>
              Render mode
            </span>
            <code style={{ fontSize: "0.875rem", color: "#94a3b8", fontFamily: "monospace" }}>
              client
            </code>
          </div>
        </div>
      </div>

      <button
        type="button"
        onDebouncedClick={refresh}
        style={{
          alignSelf: "flex-start",
          padding: "0.6rem 1.5rem",
          background: "#f59e0b",
          color: "#0f172a",
          border: "none",
          borderRadius: "0.5rem",
          fontWeight: "600",
          fontSize: "0.9rem",
          cursor: "pointer",
        }}
      >
        Refresh Time
      </button>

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
        <strong style={{ color: "#f59e0b" }}>How it works:</strong> The component checks{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          typeof document === "undefined"
        </code>{" "}
        to detect the SSR environment. The server returns an empty placeholder. Once the SPA mounts
        in the browser, the component re-renders with full reactive state — the{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          state()
        </code>{" "}
        values above only exist on the client.
      </div>
    </div>
  );
}
