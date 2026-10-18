import { compute, state } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOLID_CODE = `import { createSignal, createMemo } from "solid-js";

// Component still re-runs on signal change in Solid.
// Only the subscribed DOM expressions update (similar to Fast).
let mountCount = 0;

function Counter() {
  mountCount++;

  const [count, setCount] = createSignal(0);
  const doubled = createMemo(() => count() * 2);
  const isEven = createMemo(() => count() % 2 === 0);

  return (
    <div>
      <p>Count: {count()}</p>          {/* call () to read */}
      <p>Doubled: {doubled()}</p>
      <p>{isEven() ? "Even" : "Odd"}</p>
      <p>Mounted: {mountCount} time(s)</p>

      <button onClick={() => setCount(c => c - 1)}>-</button>
      <button onClick={() => setCount(c => c + 1)}>+</button>
      <button onClick={() => setCount(0)}>Reset</button>
    </div>
  );
}`;

const REACT_CODE = `import { useState, useMemo } from "react";

// Component RE-RUNS on every state change.
let mountCount = 0;

function Counter() {
  mountCount++; // increments on every render

  const [count, setCount] = useState(0);
  const doubled = useMemo(() => count * 2, [count]);
  const isEven = useMemo(() => count % 2 === 0, [count]);

  return (
    <div>
      <p>Count: {count}</p>
      <p>Doubled: {doubled}</p>
      <p>{isEven ? "Even" : "Odd"}</p>
      <p>Component mounted {mountCount} time(s)</p>

      <button onClick={() => setCount(c => c - 1)}>-</button>
      <button onClick={() => setCount(c => c + 1)}>+</button>
      <button onClick={() => setCount(0)}>Reset</button>
    </div>
  );
}`;

const SOURCE_CODE = `import { state, compute } from "fast";

// Component runs ONCE. Never re-executes.
let mountCount = 0;

function Counter() {
  mountCount++;

  const count = state(0);
  const doubled = compute(() => count.value * 2);
  const isEven = compute(() => count.value % 2 === 0);

  return (
    <div>
      <p>Count: {count.value}</p>
      <p>Doubled: {doubled.value}</p>
      <p>{isEven.value ? "Even" : "Odd"}</p>
      <p>Component mounted {mountCount} time(s)</p>

      <button onClick={() => count.value++}>+</button>
      <button onClick={() => count.value--}>-</button>
      <button onClick={() => count.value = 0}>Reset</button>
    </div>
  );
}`;

let mountCount = 0;

export const title = "Counter example";

export default function CounterExample() {
  mountCount++;

  const count = state(0);
  const doubled = compute(() => count.value * 2);
  const isEven = compute(() => count.value % 2 === 0);

  return (
    <ExampleShell currentHref="/examples/counter">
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
            Counter
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Demonstrates <code style={{ color: "#38bdf8" }}>state()</code> for reactive values and{" "}
            <code style={{ color: "#38bdf8" }}>compute()</code> for derived state.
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

            {/* Counter display */}
            <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
              <div
                style={{
                  fontSize: "4rem",
                  fontWeight: 800,
                  color: "#f1f5f9",
                  fontVariantNumeric: "tabular-nums",
                  lineHeight: 1,
                }}
              >
                {count}
              </div>
            </div>

            {/* Buttons */}
            <div
              style={{
                display: "flex",
                gap: "0.5rem",
                justifyContent: "center",
                marginBottom: "2rem",
              }}
            >
              <button
                type="button"
                onClick={() => count.value--}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #334155",
                  background: "#1e293b",
                  color: "#e2e8f0",
                  fontSize: "1rem",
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
                  padding: "0.5rem 1.25rem",
                  borderRadius: "0.5rem",
                  border: "none",
                  background: "#38bdf8",
                  color: "#020617",
                  fontSize: "1rem",
                  cursor: "pointer",
                  fontWeight: 700,
                }}
              >
                +
              </button>
              <button
                type="button"
                onClick={() => {
                  count.value = 0;
                }}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #334155",
                  background: "#1e293b",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  cursor: "pointer",
                }}
              >
                Reset
              </button>
            </div>

            {/* Derived values */}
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
                  Doubled
                </div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#a78bfa" }}>
                  {doubled}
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
                  Even/Odd
                </div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#34d399" }}>
                  {isEven.value ? "Even" : "Odd"}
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
                  Mount count
                </div>
                <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#fbbf24" }}>
                  {mountCount}
                </div>
              </div>
            </div>

            <p
              style={{
                fontSize: "0.8125rem",
                color: "#475569",
                marginTop: "1rem",
                marginBottom: 0,
                textAlign: "center",
              }}
            >
              The mount count stays at 1 — the component never re-runs.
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
              <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                counter.tsx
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
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#38bdf8" }}>state(0)</strong> creates a reactive value. Read
              via <code style={{ color: "#94a3b8" }}>.value</code>, write via assignment.
              Subscribers are notified only when the value actually changes.
            </div>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#38bdf8" }}>compute(fn)</strong> creates a derived value that
              auto-tracks dependencies. It is lazy (only re-evaluates when read) and memoized
              (cached until deps change).
            </div>
          </div>
        </div>

        {/* ---- Fast vs SolidStart ---- */}
        <div style={{ marginTop: "2rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "0.75rem",
              marginBottom: "1rem",
            }}
          >
            <h2
              style={{
                fontSize: "1.25rem",
                fontWeight: 700,
                color: "#f1f5f9",
                margin: 0,
                letterSpacing: "-0.025em",
              }}
            >
              React / Solid / Fast
            </h2>
            <span style={{ fontSize: "0.8125rem", color: "#64748b" }}>
              React re-renders on every change; Solid and Fast update surgically
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1rem" }}>
            {/* React panel */}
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
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#61dafb",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  React + hooks
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  counter.tsx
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
                {REACT_CODE}
              </pre>
            </div>

            {/* SolidStart panel */}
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
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#94a3b8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  SolidStart
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  counter.tsx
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
                {SOLID_CODE}
              </pre>
            </div>

            {/* Fast panel */}
            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid rgba(56,189,248,0.2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid rgba(56,189,248,0.15)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#38bdf8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Fast
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  counter.tsx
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

          {/* Diff callout */}
          <div
            style={{
              marginTop: "1rem",
              padding: "1rem 1.25rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "1rem",
              fontSize: "0.8125rem",
            }}
          >
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Read a signal
              </div>
              <code style={{ color: "#61dafb" }}>React: count</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: count()</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: count.value</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Write a signal
              </div>
              <code style={{ color: "#61dafb" }}>React: setCount(n)</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: setCount(n)</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: count.value = n</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Re-render on change
              </div>
              <code style={{ color: "#61dafb" }}>React: full component</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: affected DOM only</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: affected DOM only</code>
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
