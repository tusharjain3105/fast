import { compute, state } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOURCE_CODE = `import { state, compute } from "fast";

// These values are created ONCE when the component mounts.
// In a re-rendering framework, they'd reset on every render.
const randomId = Math.random().toString(36).slice(2, 10);
const mountTime = new Date().toLocaleTimeString();
let renderCount = 0;

function FineGrainedDemo() {
  renderCount++;

  const count = state(0);
  const name = state("Fast");
  const doubled = compute(() => count.value * 2);

  return (
    <div>
      {/* These NEVER update — they don't read any signal */}
      <p>Random ID: {randomId}</p>
      <p>Mount time: {mountTime}</p>
      <p>Render count: {renderCount}</p>

      {/* Only this text node updates when count changes */}
      <p>Count: {count.value}</p>
      <p>Doubled: {doubled.value}</p>
      <button onClick={() => count.value++}>Increment</button>

      {/* Only this text node updates when name changes */}
      <p>Hello, {name.value}!</p>
      <input onInput={(e) => name.value = e.target.value} />
    </div>
  );
}`;

const RANDOM_ID = Math.random().toString(36).slice(2, 10);
const MOUNT_TIME = new Date().toLocaleTimeString();
let renderCount = 0;

export const title = "Fine-grained updates example";

export default function FineGrainedExample() {
  renderCount++;

  const count = state(0);
  const name = state("Fast");
  const doubled = compute(() => count.value * 2);

  return (
    <ExampleShell currentHref="/examples/fine-grained">
      <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "3rem 1.5rem" }}>
        {/* Header */}
        <div style={{ marginBottom: "2rem" }}>
          <h1
            style={{
              fontSize: "2rem",
              fontWeight: 700,
              color: "#f1f5f9",
              margin: "0.75rem 0 0.5rem",
              letterSpacing: "-0.025em",
            }}
          >
            Fine-Grained Reactivity
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Only the exact DOM nodes that read a signal update. Everything else is frozen from mount
            time.
          </p>
        </div>

        {/* Two-column layout */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1.5rem",
            alignItems: "start",
          }}
        >
          {/* Demo panel */}
          <div
            style={{
              padding: "2rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
            }}
          >
            <h3
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#64748b",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                marginTop: 0,
                marginBottom: "1.5rem",
              }}
            >
              Live Demo
            </h3>

            {/* Static values — these never change */}
            <div style={{ marginBottom: "1.5rem" }}>
              <div
                style={{
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  marginBottom: "0.75rem",
                }}
              >
                Frozen at mount time (never re-rendered)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem" }}>
                <div
                  style={{
                    padding: "0.75rem",
                    borderRadius: "0.5rem",
                    background: "#020617",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: "0.6875rem", color: "#64748b", marginBottom: "0.25rem" }}>
                    Random ID
                  </div>
                  <div
                    style={{
                      fontSize: "0.875rem",
                      fontWeight: 700,
                      color: "#f472b6",
                      fontFamily: "monospace",
                    }}
                  >
                    {RANDOM_ID}
                  </div>
                </div>
                <div
                  style={{
                    padding: "0.75rem",
                    borderRadius: "0.5rem",
                    background: "#020617",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: "0.6875rem", color: "#64748b", marginBottom: "0.25rem" }}>
                    Mount Time
                  </div>
                  <div
                    style={{
                      fontSize: "0.875rem",
                      fontWeight: 700,
                      color: "#f472b6",
                      fontFamily: "monospace",
                    }}
                  >
                    {MOUNT_TIME}
                  </div>
                </div>
                <div
                  style={{
                    padding: "0.75rem",
                    borderRadius: "0.5rem",
                    background: "#020617",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: "0.6875rem", color: "#64748b", marginBottom: "0.25rem" }}>
                    Render Count
                  </div>
                  <div style={{ fontSize: "0.875rem", fontWeight: 700, color: "#f472b6" }}>
                    {renderCount}
                  </div>
                </div>
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                  textAlign: "center",
                }}
              >
                Click buttons below — these values never change.
              </p>
            </div>

            {/* Counter section — only count-bound nodes update */}
            <div
              style={{
                marginBottom: "1.5rem",
                padding: "1rem",
                borderRadius: "0.5rem",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  marginBottom: "0.75rem",
                }}
              >
                Signal: count
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "1rem",
                  marginBottom: "0.75rem",
                }}
              >
                <span
                  style={{
                    fontSize: "2rem",
                    fontWeight: 800,
                    color: "#38bdf8",
                    fontVariantNumeric: "tabular-nums",
                    minWidth: "3rem",
                    textAlign: "center",
                  }}
                >
                  {count}
                </span>
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>
                  Doubled: <span style={{ color: "#a78bfa", fontWeight: 700 }}>{doubled}</span>
                </span>
              </div>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={() => count.value--}
                  style={{
                    padding: "0.375rem 1rem",
                    borderRadius: "0.5rem",
                    border: "1px solid #334155",
                    background: "#1e293b",
                    color: "#e2e8f0",
                    fontSize: "0.875rem",
                    cursor: "pointer",
                    fontWeight: 600,
                  }}
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() => count.value++}
                  style={{
                    padding: "0.375rem 1rem",
                    borderRadius: "0.5rem",
                    border: "none",
                    background: "#38bdf8",
                    color: "#020617",
                    fontSize: "0.875rem",
                    cursor: "pointer",
                    fontWeight: 700,
                  }}
                >
                  +
                </button>
              </div>
            </div>

            {/* Name section — only name-bound nodes update */}
            <div
              style={{
                padding: "1rem",
                borderRadius: "0.5rem",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  marginBottom: "0.75rem",
                }}
              >
                Signal: name
              </div>
              <div style={{ fontSize: "1.25rem", color: "#f1f5f9", marginBottom: "0.75rem" }}>
                Hello, <span style={{ color: "#34d399", fontWeight: 700 }}>{name}</span>!
              </div>
              <input
                type="text"
                value="Fast"
                onInput={(e: InputEvent) => {
                  name.value = (e.target as HTMLInputElement).value;
                }}
                style={{
                  width: "100%",
                  padding: "0.5rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #334155",
                  background: "#020617",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  outline: "none",
                  boxSizing: "border-box",
                }}
              />
            </div>
          </div>

          {/* Source panel */}
          <div
            style={{
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "0.75rem 1rem",
                borderBottom: "1px solid #1e293b",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Source Code
              </span>
              <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                fine-grained.tsx
              </span>
            </div>
            <pre
              style={{
                margin: 0,
                padding: "1rem",
                fontSize: "0.8125rem",
                fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                color: "#94a3b8",
                lineHeight: 1.7,
                overflowX: "auto",
                whiteSpace: "pre",
              }}
            >
              {SOURCE_CODE}
            </pre>
          </div>
        </div>

        {/* Key points */}
        <div
          style={{
            marginTop: "2rem",
            padding: "1.5rem",
            borderRadius: "0.75rem",
            background: "#0f172a",
            border: "1px solid #1e293b",
          }}
        >
          <h3 style={{ fontSize: "1rem", fontWeight: 600, color: "#f1f5f9", margin: "0 0 1rem" }}>
            Key Takeaways
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1rem" }}>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#f472b6" }}>No re-rendering.</strong> The random ID, mount
              timestamp, and render count are computed once. They never change no matter how many
              state updates happen.
            </div>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#38bdf8" }}>Surgical DOM updates.</strong> Incrementing{" "}
              <code style={{ color: "#94a3b8" }}>count</code> only touches the text nodes that read
              it. The greeting text stays untouched, and vice versa.
            </div>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#34d399" }}>Zero overhead.</strong> No diffing, no virtual
              DOM, no memoization wrappers. Each signal knows exactly which DOM node to update.
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
