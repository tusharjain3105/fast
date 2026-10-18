import { compute, state } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOURCE_CODE = `import { state, compute } from "fast";

function IndependentSignals() {
  // Three independent signals — updating one
  // never touches DOM bound to the others.
  const temperature = state(72);
  const unit = state("F");
  const city = state("San Francisco");

  const display = compute(() => {
    const t = temperature.value;
    if (unit.value === "C") return \`\${Math.round((t - 32) * 5 / 9)}°C\`;
    return \`\${t}°F\`;
  });

  const label = compute(() =>
    temperature.value > 85 ? "Hot"
    : temperature.value > 65 ? "Nice"
    : temperature.value > 45 ? "Cool"
    : "Cold"
  );

  return (
    <div>
      {/* Changing city does NOT re-evaluate temperature */}
      <h2>{city.value} Weather</h2>
      <p>{display.value} — {label.value}</p>

      <input type="range" min={0} max={120}
        value={temperature.value}
        onInput={(e) => temperature.value = +e.target.value}
      />
      <input value={city.value}
        onInput={(e) => city.value = e.target.value}
      />
      <button onClick={() =>
        unit.value = unit.value === "F" ? "C" : "F"
      }>
        Toggle °{unit.value}
      </button>
    </div>
  );
}`;

export const title = "Independent signals example";

export default function IndependentSignalsExample() {
  const temperature = state(72);
  const unit = state("F");
  const city = state("San Francisco");

  const display = compute(() => {
    const t = temperature.value;
    if (unit.value === "C") return `${Math.round(((t - 32) * 5) / 9)}°C`;
    return `${t}°F`;
  });

  const label = compute(() =>
    temperature.value > 85
      ? "Hot"
      : temperature.value > 65
        ? "Nice"
        : temperature.value > 45
          ? "Cool"
          : "Cold",
  );

  const labelColor = compute(() => {
    const t = temperature.value;
    if (t > 85) return "#ef4444";
    if (t > 65) return "#34d399";
    if (t > 45) return "#38bdf8";
    return "#a78bfa";
  });

  return (
    <ExampleShell currentHref="/examples/independent-signals">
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
            Independent Signals
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Three separate signals — <code style={{ color: "#38bdf8" }}>temperature</code>,{" "}
            <code style={{ color: "#34d399" }}>city</code>, and{" "}
            <code style={{ color: "#a78bfa" }}>unit</code>. Changing one never touches DOM bound to
            another.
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

            {/* Weather display */}
            <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
              <div style={{ fontSize: "0.875rem", color: "#64748b", marginBottom: "0.25rem" }}>
                Weather in
              </div>
              <div
                style={{
                  fontSize: "1.5rem",
                  fontWeight: 700,
                  color: "#34d399",
                  marginBottom: "0.5rem",
                }}
              >
                {city}
              </div>
              <div
                style={{
                  fontSize: "3.5rem",
                  fontWeight: 800,
                  color: "#f1f5f9",
                  fontVariantNumeric: "tabular-nums",
                  lineHeight: 1,
                  marginBottom: "0.25rem",
                }}
              >
                {display}
              </div>
              <div
                style={{
                  fontSize: "1rem",
                  fontWeight: 600,
                  marginTop: "0.5rem",
                }}
              >
                <span style={{ color: labelColor.value }}>{label}</span>
              </div>
            </div>

            {/* Signal: temperature */}
            <div
              style={{
                marginBottom: "1rem",
                padding: "1rem",
                borderRadius: "0.5rem",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: "0.5rem",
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
                  Signal: temperature
                </span>
                <span
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 700,
                    color: "#f1f5f9",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {temperature}
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="120"
                value="72"
                onInput={(e: InputEvent) => {
                  temperature.value = +(e.target as HTMLInputElement).value;
                }}
                style={{ width: "100%", accentColor: "#38bdf8" }}
              />
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.6875rem",
                  color: "#475569",
                  marginTop: "0.25rem",
                }}
              >
                <span>0</span>
                <span>120</span>
              </div>
            </div>

            {/* Signal: city */}
            <div
              style={{
                marginBottom: "1rem",
                padding: "1rem",
                borderRadius: "0.5rem",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  color: "#34d399",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  marginBottom: "0.5rem",
                }}
              >
                Signal: city
              </div>
              <input
                type="text"
                value="San Francisco"
                onInput={(e: InputEvent) => {
                  city.value = (e.target as HTMLInputElement).value;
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
              <p
                style={{
                  fontSize: "0.6875rem",
                  color: "#475569",
                  marginTop: "0.375rem",
                  marginBottom: 0,
                }}
              >
                Changing the city name does NOT cause the temperature display to update.
              </p>
            </div>

            {/* Signal: unit */}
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
                  color: "#a78bfa",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  marginBottom: "0.5rem",
                }}
              >
                Signal: unit
              </div>
              <button
                type="button"
                onClick={() => {
                  unit.value = unit.value === "F" ? "C" : "F";
                }}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "0.5rem",
                  border: "none",
                  background: "#a78bfa",
                  color: "#020617",
                  fontSize: "0.875rem",
                  cursor: "pointer",
                  fontWeight: 700,
                }}
              >
                Toggle to °{unit.value === "F" ? "C" : "F"}
              </button>
              <p
                style={{
                  fontSize: "0.6875rem",
                  color: "#475569",
                  marginTop: "0.375rem",
                  marginBottom: 0,
                }}
              >
                Toggling the unit only re-evaluates the{" "}
                <code style={{ color: "#94a3b8" }}>display</code> compute — not the city or label.
              </p>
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
                independent-signals.tsx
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
              <strong style={{ color: "#38bdf8" }}>Independent signals.</strong> Each{" "}
              <code style={{ color: "#94a3b8" }}>state()</code> is its own signal. Updating{" "}
              <code style={{ color: "#94a3b8" }}>temperature</code> never touches the city text
              node.
            </div>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#34d399" }}>Smart compute().</strong> The{" "}
              <code style={{ color: "#94a3b8" }}>display</code> compute tracks both{" "}
              <code style={{ color: "#94a3b8" }}>temperature</code> and{" "}
              <code style={{ color: "#94a3b8" }}>unit</code> — it re-evaluates only when either
              changes, not when city changes.
            </div>
            <div style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#a78bfa" }}>No wasted work.</strong> In React, changing any
              state re-runs the entire component. Here, each signal update is a direct DOM write —
              no diffing needed.
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
