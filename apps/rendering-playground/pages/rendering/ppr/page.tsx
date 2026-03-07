// ---------------------------------------------------------------------------
// Partial Pre-Rendering (PPR) — render: "ppr"
//
// The static shell is built once (like static), but <Dynamic> holes are
// filled at request time and streamed to the browser.
//
// Shell pass:  <Dynamic> renders its `fallback` prop + a data-dynamic-id marker.
// Holes pass:  <Dynamic> captures its `children` HTML, wrapped in comment markers.
// Client:      patchDynamicHoles() swaps fallback content with hole HTML.
//
// The dev server uses renderPPRShell + renderPPRHoles to demonstrate the
// phased behaviour: the HTML source shows the skeleton fallback + a patch
// script that injects real content before the SPA boots.
// ---------------------------------------------------------------------------

import { Dynamic } from "@fast/core";

// Tells the dev server to use PPR rendering for this page.
export const renderMode = "ppr";

// Demo-only: delay hole patching so the skeleton is briefly visible.
// This simulates the network round-trip that would occur in production
// while the server streams the dynamic hole content to the browser.
// Remove or set to 0 to patch instantly (production-like behaviour).
export const pprPatchDelay = 0;

// Captured at module scope — part of the static shell (build time).
const SHELL_TIME = new Date();

function Skeleton({ height = "1rem", width = "100%" }: { height?: string; width?: string }) {
  return (
    <div
      style={{
        height,
        width,
        background: "linear-gradient(90deg, #1e293b 25%, #334155 50%, #1e293b 75%)",
        borderRadius: "0.25rem",
        animation: "pulse 1.5s ease-in-out infinite",
      }}
    />
  );
}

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

export default function PPRPage() {
  // Captured inside the component — part of the dynamic hole (request time).
  const requestTime = new Date();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.4rem",
            padding: "0.25rem 0.75rem",
            background: "#8b5cf622",
            border: "1px solid #8b5cf666",
            borderRadius: "9999px",
            fontSize: "0.75rem",
            fontWeight: "600",
            color: "#8b5cf6",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            marginBottom: "1rem",
          }}
        >
          Shell + Holes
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
          Partial Pre-Rendering
        </h1>
        <p style={{ margin: "0", color: "#94a3b8", lineHeight: "1.6", maxWidth: "560px" }}>
          The static shell is cached at build time. Each{" "}
          <code
            style={{
              background: "#1e293b",
              padding: "0.1rem 0.4rem",
              borderRadius: "0.25rem",
              fontSize: "0.85em",
            }}
          >
            {"<Dynamic>"}
          </code>{" "}
          hole is filled at request time, streamed into the page after the shell is delivered.
        </p>
      </div>

      {/* ---- Static shell section ---- */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "0.75rem",
          border: "1px solid #8b5cf633",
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
              background: "#10b981",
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
            Static Shell (build time)
          </span>
        </div>
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <InfoRow label="Shell rendered at" value={SHELL_TIME.toISOString()} accent="#10b981" />
          <InfoRow label="Timestamp scope" value="module (build time)" accent="#94a3b8" />
        </div>
      </div>

      {/* ---- Dynamic hole ---- */}
      <Dynamic
        fallback={
          <div
            style={{
              background: "#1e293b",
              borderRadius: "0.75rem",
              border: "1px solid #8b5cf633",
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
                Dynamic Hole (loading...)
              </span>
            </div>
            <div
              style={{
                padding: "1rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
              }}
            >
              <Skeleton height="1.5rem" width="70%" />
              <Skeleton height="1.5rem" width="55%" />
            </div>
          </div>
        }
      >
        <div
          style={{
            background: "#1e293b",
            borderRadius: "0.75rem",
            border: "1px solid #8b5cf633",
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
                background: "#8b5cf6",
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
              Dynamic Hole (request time)
            </span>
          </div>
          <div
            style={{
              padding: "1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
            }}
          >
            <InfoRow
              label="Hole filled at (ISO)"
              value={requestTime.toISOString()}
              accent="#8b5cf6"
            />
            <InfoRow
              label="Timestamp scope"
              value="component body (request time)"
              accent="#94a3b8"
            />
          </div>
        </div>
      </Dynamic>

      <div
        style={{
          padding: "1rem 1.25rem",
          background: "#8b5cf611",
          border: "1px solid #8b5cf633",
          borderRadius: "0.5rem",
          fontSize: "0.875rem",
          color: "#94a3b8",
          lineHeight: "1.6",
        }}
      >
        <strong style={{ color: "#8b5cf6" }}>Dev server note:</strong> In the dev server, all
        requests go through normal SSR so{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          {"<Dynamic>"}
        </code>{" "}
        renders children directly (you see the filled hole immediately). In production, use{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          renderPPRShell
        </code>{" "}
        +{" "}
        <code
          style={{
            background: "#0f172a",
            padding: "0.1rem 0.4rem",
            borderRadius: "0.25rem",
            fontSize: "0.85em",
          }}
        >
          renderPPRHoles
        </code>{" "}
        to serve the skeleton first, then stream the real content.
      </div>
    </div>
  );
}
