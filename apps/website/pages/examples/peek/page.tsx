import { compute, state } from "@fast/core";
import { ExampleShell } from "../_shell";

const SOURCE_CODE = `import { state, compute } from "fast";

const count = state(0);
const multiplier = state(2);

// TRACKED: re-runs when count OR multiplier changes
const tracked = compute(() => count.value * multiplier.value);

// PEEKED: re-runs ONLY when count changes
// multiplier.peek() reads the value without subscribing
const peeked = compute(() => count.value * multiplier.peek());

// Use peek() when you need the current value
// but don't want to create a reactive dependency.`;

export default function PeekExample() {
  const count = state(0);
  const multiplier = state(2);

  // Track how many times each compute re-evaluates.
  const trackedEvals = state(0);
  const peekedEvals = state(0);

  const tracked = compute(() => {
    return count.value * multiplier.value;
  });

  tracked.subscribe(() => {
    trackedEvals.value++;
  });

  const peeked = compute(() => {
    return count.value * multiplier.peek();
  });
  
  peeked.subscribe(() => {
    peekedEvals.value++;
  })

  return (
    <ExampleShell currentHref="/examples/peek">
      <div
        style={{ maxWidth: "72rem", margin: "0 auto", padding: "3rem 1.5rem" }}
      >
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
            peek()
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Read a signal's current value{" "}
            <strong style={{ color: "#94a3b8" }}>without</strong> creating a
            reactive dependency. Useful for event handlers, logging, and
            one-shot reads inside compute().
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

            {/* Signals */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "1rem",
                marginBottom: "1.5rem",
              }}
            >
              {/* count signal */}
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
                  count
                </div>
                <div
                  style={{
                    fontSize: "2rem",
                    fontWeight: 800,
                    color: "#38bdf8",
                    fontVariantNumeric: "tabular-nums",
                    textAlign: "center",
                    marginBottom: "0.75rem",
                  }}
                >
                  {count}
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    justifyContent: "center",
                  }}
                >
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

              {/* multiplier signal */}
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
                  multiplier
                </div>
                <div
                  style={{
                    fontSize: "2rem",
                    fontWeight: 800,
                    color: "#a78bfa",
                    fontVariantNumeric: "tabular-nums",
                    textAlign: "center",
                    marginBottom: "0.75rem",
                  }}
                >
                  {multiplier}
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    justifyContent: "center",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => multiplier.value--}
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
                    onClick={() => multiplier.value++}
                    style={{
                      padding: "0.375rem 1rem",
                      borderRadius: "0.5rem",
                      border: "none",
                      background: "#a78bfa",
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
            </div>

            {/* Results comparison */}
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
              Computed results
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "0.75rem",
                marginBottom: "1rem",
              }}
            >
              {/* Tracked compute */}
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                }}
              >
                <div
                  style={{
                    fontSize: "0.6875rem",
                    color: "#64748b",
                    marginBottom: "0.5rem",
                  }}
                >
                  count.value * multiplier.value
                </div>
                <div
                  style={{
                    fontSize: "1.5rem",
                    fontWeight: 800,
                    color: "#34d399",
                    fontVariantNumeric: "tabular-nums",
                    marginBottom: "0.5rem",
                  }}
                >
                  {tracked}
                </div>
                <div style={{ fontSize: "0.75rem", color: "#475569" }}>
                  Re-evaluations:{" "}
                  <span
                    style={{
                      color: "#34d399",
                      fontWeight: 700,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {trackedEvals}
                  </span>
                </div>
              </div>

              {/* Peeked compute */}
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                }}
              >
                <div
                  style={{
                    fontSize: "0.6875rem",
                    color: "#64748b",
                    marginBottom: "0.5rem",
                  }}
                >
                  count.value * multiplier.peek()
                </div>
                <div
                  style={{
                    fontSize: "1.5rem",
                    fontWeight: 800,
                    color: "#fbbf24",
                    fontVariantNumeric: "tabular-nums",
                    marginBottom: "0.5rem",
                  }}
                >
                  {peeked}
                </div>
                <div style={{ fontSize: "0.75rem", color: "#475569" }}>
                  Re-evaluations:{" "}
                  <span
                    style={{
                      color: "#fbbf24",
                      fontWeight: 700,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {peekedEvals}
                  </span>
                </div>
              </div>
            </div>

            <p
              style={{
                fontSize: "0.8125rem",
                color: "#475569",
                margin: "1rem 0 0",
                textAlign: "center",
                lineHeight: 1.6,
              }}
            >
              Change <strong style={{ color: "#a78bfa" }}>multiplier</strong> —
              the tracked compute re-evaluates, but the peeked one does not.
            </p>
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
              <span
                style={{
                  fontSize: "0.6875rem",
                  fontFamily: "monospace",
                  color: "#475569",
                }}
              >
                peek.tsx
              </span>
            </div>
            <pre
              style={{
                margin: 0,
                padding: "1rem",
                fontSize: "0.8125rem",
                fontFamily:
                  "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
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
          <h3
            style={{
              fontSize: "1rem",
              fontWeight: 600,
              color: "#f1f5f9",
              margin: "0 0 1rem",
            }}
          >
            Key Takeaways
          </h3>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "1rem",
            }}
          >
            <div
              style={{
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.6,
              }}
            >
              <strong style={{ color: "#fbbf24" }}>.peek()</strong> reads the
              current value of a state or compute without registering a tracking
              dependency. The caller will <em>not</em> re-run when that signal
              changes.
            </div>
            <div
              style={{
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.6,
              }}
            >
              <strong style={{ color: "#38bdf8" }}>Use cases:</strong> event
              handlers that read a signal once, logging current values, breaking
              circular dependencies, and intentionally skipping reactivity for
              performance.
            </div>
            <div
              style={{
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.6,
              }}
            >
              <strong style={{ color: "#34d399" }}>
                Both state() and compute()
              </strong>{" "}
              expose peek(). On compute(), it still evaluates a stale cache — it
              just doesn't subscribe the reader.
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
