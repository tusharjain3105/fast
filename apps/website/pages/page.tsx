import { compute, state } from "@fast/core";

// ---------------------------------------------------------------------------
// Shared code block helper
// ---------------------------------------------------------------------------

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  return (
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
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.5rem 1rem",
          borderBottom: "1px solid #1e293b",
        }}
      >
        <span
          style={{
            fontSize: "0.75rem",
            fontFamily: "monospace",
            color: "#475569",
          }}
        >
          {lang ?? "tsx"}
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
        {code}
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feature cards data
// ---------------------------------------------------------------------------

const FEATURES = [
  {
    icon: "&#9889;",
    title: "Fine-Grained Reactivity",
    description:
      "Only the exact DOM nodes that depend on changed state update. No virtual DOM, no diffing, no wasted work.",
    color: "#38bdf8",
  },
  {
    icon: "&#128736;",
    title: "Components Run Once",
    description:
      "Component functions execute once at mount. Reactivity lives in primitives, not re-renders.",
    color: "#a78bfa",
  },
  {
    icon: "&#128230;",
    title: "Batteries Included",
    description:
      "Routing, SSR, database, auth, real-time, forms, and dev studio. One install, full stack.",
    color: "#34d399",
  },
  {
    icon: "&#128640;",
    title: "Bun-First",
    description:
      "Built for Bun from the ground up. Native SQLite, native serve, native bundler. Zero Node.js baggage.",
    color: "#fbbf24",
  },
];

const PRIMITIVES = [
  {
    name: "state()",
    desc: "Reactive value",
    example: "const count = state(0);\ncount.value++;",
  },
  {
    name: "store()",
    desc: "Reactive object",
    example: 'const user = store({ name: "Alice" });\nuser.name = "Bob";',
  },
  {
    name: "compute()",
    desc: "Derived value",
    example: "const doubled = compute(\n  () => count.value * 2\n);",
  },
  {
    name: "query()",
    desc: "Async data",
    example: `const data = query(\n  () => fetch(\`/api/\${id.value}\`)\n);`,
  },
  {
    name: "form()",
    desc: "Form state",
    example: 'const f = form({\n  fields: { email: { value: "" } }\n});',
  },
];

// ---------------------------------------------------------------------------
// Landing Page
// ---------------------------------------------------------------------------

let renderCount = 0;

export default function HomePage() {
  renderCount++;
  const count = state(0);
  const doubled = compute(() => count.value * 2);

  return (
    <div>
      {/* ---- Hero ---- */}
      <section
        style={{
          padding: "6rem 1.5rem 4rem",
          textAlign: "center",
          maxWidth: "64rem",
          margin: "0 auto",
        }}
      >
        <div
          style={{
            display: "inline-block",
            padding: "0.375rem 1rem",
            borderRadius: "9999px",
            border: "1px solid rgba(56,189,248,0.2)",
            background: "rgba(56,189,248,0.06)",
            fontSize: "0.8125rem",
            color: "#38bdf8",
            marginBottom: "1.5rem",
          }}
        >
          Fine-grained reactivity for the modern web
        </div>
        <h1
          style={{
            fontSize: "clamp(2.5rem, 6vw, 4.5rem)",
            fontWeight: 800,
            letterSpacing: "-0.04em",
            lineHeight: 1.1,
            margin: "0 0 1.5rem",
            color: "#f1f5f9",
          }}
        >
          Build faster with
          <br />
          <span
            style={{
              background: "linear-gradient(135deg, #38bdf8, #818cf8)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            less complexity
          </span>
        </h1>
        <p
          style={{
            fontSize: "1.25rem",
            color: "#64748b",
            maxWidth: "40rem",
            margin: "0 auto 2.5rem",
            lineHeight: 1.7,
          }}
        >
          Fast is a complete full-stack framework built on Bun. Components run once. Only changed
          DOM nodes update. No virtual DOM. No manual memoization. No hooks rules.
        </p>
        <div
          style={{
            display: "flex",
            gap: "0.75rem",
            justifyContent: "center",
            flexWrap: "wrap",
          }}
        >
          <a
            href="/docs"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              background: "#38bdf8",
              color: "#020617",
              fontWeight: 600,
              fontSize: "0.9375rem",
              textDecoration: "none",
              transition: "background 0.15s",
            }}
          >
            Get Started
          </a>
          <a
            href="/examples"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              border: "1px solid #334155",
              color: "#e2e8f0",
              fontWeight: 500,
              fontSize: "0.9375rem",
              textDecoration: "none",
              transition: "border-color 0.15s",
            }}
          >
            View Examples
          </a>
          <a
            href="/sse"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              background: "rgba(56,189,248,0.1)",
              color: "#38bdf8",
              fontWeight: 600,
              fontSize: "0.9375rem",
              textDecoration: "none",
              border: "1px solid rgba(56,189,248,0.2)",
              transition: "background 0.15s",
            }}
          >
            SSE Showcase
          </a>
        </div>
      </section>

      {/* ---- Hero code snippet ---- */}
      <section
        style={{
          maxWidth: "48rem",
          margin: "0 auto 5rem",
          padding: "0 1.5rem",
        }}
      >
        <CodeBlock
          lang="tsx"
          code={`function Counter() {
  const count = state(0);
  const doubled = compute(() => count.value * 2);

  return (
    <div>
      <p>Count: {count.value}</p>      // only this text node updates
      <p>Doubled: {doubled.value}</p>  // and this one
      <button onClick={() => count.value++}>+</button>
    </div>
  );
}
// Component runs ONCE. Only the two <p> text nodes react.`}
        />
      </section>

      {/* ---- Why Fast ---- */}
      <section
        style={{
          maxWidth: "72rem",
          margin: "0 auto 5rem",
          padding: "0 1.5rem",
        }}
      >
        <h2
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            textAlign: "center",
            color: "#f1f5f9",
            marginBottom: "3rem",
          }}
        >
          Why Fast
        </h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: "1.25rem",
          }}
        >
          {FEATURES.map((f) => (
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
                transition: "border-color 0.2s",
              }}
            >
              <div style={{ fontSize: "1.75rem", marginBottom: "0.75rem" }}>{f.icon}</div>
              <h3
                style={{
                  fontSize: "1.0625rem",
                  fontWeight: 600,
                  color: f.color,
                  margin: "0 0 0.5rem",
                }}
              >
                {f.title}
              </h3>
              <p
                style={{
                  fontSize: "0.875rem",
                  color: "#94a3b8",
                  lineHeight: 1.6,
                  margin: 0,
                }}
              >
                {f.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ---- Live Interactive Demo ---- */}
      <section
        style={{
          maxWidth: "48rem",
          margin: "0 auto 5rem",
          padding: "0 1.5rem",
        }}
      >
        <h2
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            textAlign: "center",
            color: "#f1f5f9",
            marginBottom: "0.75rem",
          }}
        >
          Try It Live
        </h2>
        <p
          style={{
            textAlign: "center",
            color: "#64748b",
            marginBottom: "2rem",
            fontSize: "1rem",
          }}
        >
          This counter uses real <code style={{ color: "#38bdf8" }}>state()</code> and{" "}
          <code style={{ color: "#38bdf8" }}>compute()</code>. The component body ran{" "}
          <strong style={{ color: "#fbbf24" }}>{renderCount} time</strong>.
        </p>

        <div
          style={{
            padding: "2rem",
            borderRadius: "0.75rem",
            background: "#0f172a",
            border: "1px solid #1e293b",
            textAlign: "center",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "1.25rem",
              marginBottom: "1.5rem",
            }}
          >
            <button
              type="button"
              onClick={() => count.value--}
              style={{
                width: "3rem",
                height: "3rem",
                borderRadius: "0.5rem",
                border: "1px solid #334155",
                background: "#1e293b",
                color: "#e2e8f0",
                fontSize: "1.25rem",
                cursor: "pointer",
                fontWeight: 700,
              }}
            >
              -
            </button>
            <span
              style={{
                fontSize: "3rem",
                fontWeight: 800,
                color: "#f1f5f9",
                minWidth: "5rem",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {count}
            </span>
            <button
              type="button"
              onClick={() => count.value++}
              style={{
                width: "3rem",
                height: "3rem",
                borderRadius: "0.5rem",
                border: "none",
                background: "#38bdf8",
                color: "#020617",
                fontSize: "1.25rem",
                cursor: "pointer",
                fontWeight: 700,
              }}
            >
              +
            </button>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              gap: "2rem",
              fontSize: "0.875rem",
            }}
          >
            <span style={{ color: "#64748b" }}>
              Doubled: <span style={{ color: "#a78bfa", fontWeight: 600 }}>{doubled}</span>
            </span>
            <span style={{ color: "#64748b" }}>
              Render count: <span style={{ color: "#fbbf24", fontWeight: 600 }}>{renderCount}</span>
            </span>
          </div>
        </div>
      </section>

      {/* ---- React vs Fast ---- */}
      <section
        style={{
          maxWidth: "72rem",
          margin: "0 auto 5rem",
          padding: "0 1.5rem",
        }}
      >
        <h2
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            textAlign: "center",
            color: "#f1f5f9",
            marginBottom: "0.75rem",
          }}
        >
          React vs Fast
        </h2>
        <p
          style={{
            textAlign: "center",
            color: "#64748b",
            marginBottom: "2rem",
            maxWidth: "36rem",
            margin: "0 auto 2rem",
          }}
        >
          React re-renders the entire component. Fast updates only the DOM nodes that changed.
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1rem",
          }}
        >
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#64748b",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                marginBottom: "0.5rem",
              }}
            >
              React 19 + Compiler
            </div>
            <CodeBlock
              lang="tsx"
              code={`function Counter() {
  // Re-runs on every state change
  const [count, setCount] = useState(0);
  // Compiler auto-memoizes, but component
  // still re-runs + vDOM still diffs
  const doubled = count * 2;

  console.log("re-rendering"); // fires every time

  return (
    <div>
      <p>{count}</p>
      <p>{doubled}</p>
      <button onClick={() => setCount(c => c + 1)}>+</button>
    </div>
  );
}`}
            />
          </div>
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#38bdf8",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                marginBottom: "0.5rem",
              }}
            >
              Fast
            </div>
            <CodeBlock
              lang="tsx"
              code={`function Counter() {
  // Runs ONCE at mount. Never again.
  const count = state(0);
  // Auto-tracked, recomputes only when
  // count changes. No manual deps.
  const doubled = compute(() => count.value * 2);

  console.log("mounting"); // fires once

  return (
    <div>
      <p>{count.value}</p>      {/* text node reacts */}
      <p>{doubled.value}</p>   {/* text node reacts */}
      <button onClick={() => count.value++}>+</button>
    </div>
  );
}`}
            />
          </div>
        </div>
      </section>

      {/* ---- Primitives Grid ---- */}
      <section
        style={{
          maxWidth: "72rem",
          margin: "0 auto 5rem",
          padding: "0 1.5rem",
        }}
      >
        <h2
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            textAlign: "center",
            color: "#f1f5f9",
            marginBottom: "0.75rem",
          }}
        >
          Five Primitives. Entire Stack.
        </h2>
        <p
          style={{
            textAlign: "center",
            color: "#64748b",
            marginBottom: "2rem",
            maxWidth: "36rem",
            margin: "0 auto 2rem",
          }}
        >
          Every reactive need maps to a single primitive. No hooks. No context providers.
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            gap: "1rem",
          }}
        >
          {PRIMITIVES.map((p) => (
            <div
              style={{
                padding: "1.25rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  fontSize: "1rem",
                  fontWeight: 700,
                  color: "#38bdf8",
                  fontFamily: "monospace",
                  marginBottom: "0.25rem",
                }}
              >
                {p.name}
              </div>
              <div
                style={{
                  fontSize: "0.8125rem",
                  color: "#64748b",
                  marginBottom: "0.75rem",
                }}
              >
                {p.desc}
              </div>
              <pre
                style={{
                  margin: 0,
                  fontSize: "0.75rem",
                  fontFamily: "'SF Mono', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.6,
                  whiteSpace: "pre",
                }}
              >
                {p.example}
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* ---- Get Started ---- */}
      <section
        style={{
          maxWidth: "48rem",
          margin: "0 auto 6rem",
          padding: "0 1.5rem",
          textAlign: "center",
        }}
      >
        <h2
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            letterSpacing: "-0.025em",
            color: "#f1f5f9",
            marginBottom: "1rem",
          }}
        >
          Get Started in Seconds
        </h2>
        <div
          style={{
            borderRadius: "0.75rem",
            background: "#0f172a",
            border: "1px solid #1e293b",
            padding: "1.5rem",
            textAlign: "left",
          }}
        >
          <pre
            style={{
              margin: 0,
              fontSize: "0.875rem",
              fontFamily: "'SF Mono', monospace",
              color: "#94a3b8",
              lineHeight: 2,
            }}
          >
            <span style={{ color: "#64748b" }}>$</span>{" "}
            <span style={{ color: "#38bdf8" }}>bun create fast</span> my-app
            {"\n"}
            <span style={{ color: "#64748b" }}>$</span> cd my-app{"\n"}
            <span style={{ color: "#64748b" }}>$</span>{" "}
            <span style={{ color: "#38bdf8" }}>bun fast dev</span>
            {"\n"}
            <span style={{ color: "#34d399" }}>&#9889; App: http://localhost:3000</span>
            {"\n"}
            <span style={{ color: "#a78bfa" }}>&#9881; Studio: http://localhost:3001</span>
          </pre>
        </div>
        <div
          style={{
            marginTop: "2rem",
            display: "flex",
            gap: "0.75rem",
            justifyContent: "center",
          }}
        >
          <a
            href="/docs"
            style={{
              display: "inline-flex",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              background: "#38bdf8",
              color: "#020617",
              fontWeight: 600,
              fontSize: "0.9375rem",
              textDecoration: "none",
            }}
          >
            Read the Docs
          </a>
          <a
            href="/compare"
            style={{
              display: "inline-flex",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              border: "1px solid #334155",
              color: "#e2e8f0",
              fontWeight: 500,
              fontSize: "0.9375rem",
              textDecoration: "none",
            }}
          >
            Compare with React
          </a>
        </div>
      </section>
    </div>
  );
}
