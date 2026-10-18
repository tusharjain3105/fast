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
      <div style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #1e293b" }}>
        <span style={{ fontSize: "0.75rem", fontFamily: "monospace", color: "#475569" }}>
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

function ComparisonRow({ title, react, fast }: { title: string; react: string; fast: string }) {
  return (
    <div style={{ marginBottom: "2.5rem" }}>
      <h3 style={{ fontSize: "1.125rem", fontWeight: 600, color: "#f1f5f9", margin: "0 0 1rem" }}>
        {title}
      </h3>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
        <div>
          <div
            style={{
              fontSize: "0.6875rem",
              fontWeight: 600,
              color: "#64748b",
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              marginBottom: "0.5rem",
            }}
          >
            React 19 + Compiler
          </div>
          <CodeBlock code={react} />
        </div>
        <div>
          <div
            style={{
              fontSize: "0.6875rem",
              fontWeight: 600,
              color: "#38bdf8",
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              marginBottom: "0.5rem",
            }}
          >
            Fast
          </div>
          <CodeBlock code={fast} />
        </div>
      </div>
    </div>
  );
}

const FEATURE_MATRIX = [
  {
    feature: "Rendering model",
    react18: "Virtual DOM + diff",
    react19: "Virtual DOM + diff",
    fast: "Fine-grained signals",
  },
  {
    feature: "Components re-run on state change",
    react18: "Yes",
    react19: "Yes (skipped if inputs identical)",
    fast: "Never",
  },
  { feature: "Memoization", react18: "Manual", react19: "Auto (compiler)", fast: "Not needed" },
  { feature: "vDOM diff on update", react18: "Yes", react19: "Yes", fast: "No" },
  {
    feature: "Update granularity",
    react18: "Component subtree",
    react19: "Component subtree",
    fast: "Individual DOM node",
  },
  {
    feature: "State primitive",
    react18: "useState (hook)",
    react19: "useState (hook)",
    fast: "state() (module-level)",
  },
  {
    feature: "Derived state",
    react18: "useMemo + manual deps",
    react19: "useMemo (auto by compiler)",
    fast: "compute() (auto-tracked)",
  },
  {
    feature: "Async data",
    react18: "TanStack Query",
    react19: "TanStack Query",
    fast: "query() (built-in)",
  },
  {
    feature: "Global state",
    react18: "Context / Redux",
    react19: "Context / Redux",
    fast: "Module-level store()",
  },
  {
    feature: "Forms",
    react18: "React Hook Form",
    react19: "React Hook Form",
    fast: "form() (built-in)",
  },
  {
    feature: "Database",
    react18: "External (Prisma)",
    react19: "External (Prisma)",
    fast: "createDb on bun:sqlite (built-in)",
  },
  {
    feature: "Auth",
    react18: "NextAuth / Clerk",
    react19: "NextAuth / Clerk",
    fast: "fast/auth (built-in)",
  },
  {
    feature: "Real-time",
    react18: "Socket.io / Ably",
    react19: "Socket.io / Ably",
    fast: "live() + channel()",
  },
  { feature: "Dev studio", react18: "None", react19: "None", fast: "Built-in" },
  { feature: "Runtime", react18: "Node.js / Edge", react19: "Node.js / Edge", fast: "Bun" },
];

export const title = "Comparison";

export default function ComparePage() {
  return (
    <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "4rem 1.5rem" }}>
      {/* Header */}
      <h1
        style={{
          fontSize: "2.5rem",
          fontWeight: 800,
          letterSpacing: "-0.04em",
          color: "#f1f5f9",
          marginBottom: "0.75rem",
        }}
      >
        Fast vs React
      </h1>
      <p
        style={{
          fontSize: "1.125rem",
          color: "#64748b",
          marginBottom: "4rem",
          maxWidth: "48rem",
          lineHeight: 1.7,
        }}
      >
        An honest, technical comparison of architectural differences. React is a mature ecosystem
        with a massive community. Fast takes a fundamentally different approach to the same
        problems.
      </p>

      {/* ---- Rendering Model ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1rem",
            letterSpacing: "-0.025em",
          }}
        >
          The Rendering Model
        </h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1.5rem",
            marginBottom: "2rem",
          }}
        >
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
            }}
          >
            <h3
              style={{ fontSize: "1rem", fontWeight: 600, color: "#94a3b8", margin: "0 0 0.75rem" }}
            >
              React: Re-render + Diff
            </h3>
            <ol
              style={{
                margin: 0,
                paddingLeft: "1.25rem",
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.8,
              }}
            >
              <li>State changes</li>
              <li>Component function re-runs</li>
              <li>New virtual DOM tree is produced</li>
              <li>React diffs new vs old tree</li>
              <li>Minimal DOM patches applied</li>
            </ol>
            <p
              style={{
                fontSize: "0.8125rem",
                color: "#64748b",
                marginBottom: 0,
                marginTop: "0.75rem",
              }}
            >
              React 19's compiler auto-inserts useMemo/useCallback, but the re-render + diff cycle
              remains.
            </p>
          </div>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid rgba(56,189,248,0.2)",
            }}
          >
            <h3
              style={{ fontSize: "1rem", fontWeight: 600, color: "#38bdf8", margin: "0 0 0.75rem" }}
            >
              Fast: Push-based Signals
            </h3>
            <ol
              style={{
                margin: 0,
                paddingLeft: "1.25rem",
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.8,
              }}
            >
              <li>State changes</li>
              <li>Signal notifies subscribed DOM nodes directly</li>
              <li>Only those exact nodes update</li>
            </ol>
            <p
              style={{
                fontSize: "0.8125rem",
                color: "#64748b",
                marginBottom: 0,
                marginTop: "0.75rem",
              }}
            >
              No component re-execution. No virtual DOM. No diffing. The component function ran once
              at mount and never again.
            </p>
          </div>
        </div>
      </section>

      {/* ---- What React Compiler Does and Doesn't Do ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1rem",
            letterSpacing: "-0.025em",
          }}
        >
          What React Compiler Does and Doesn't Do
        </h2>
        <div
          style={{
            padding: "1.5rem",
            borderRadius: "0.75rem",
            background: "#0f172a",
            border: "1px solid #1e293b",
            marginBottom: "1.5rem",
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2rem" }}>
            <div>
              <h4
                style={{
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  color: "#34d399",
                  margin: "0 0 0.75rem",
                }}
              >
                What it does
              </h4>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: "1.25rem",
                  fontSize: "0.875rem",
                  color: "#94a3b8",
                  lineHeight: 1.8,
                }}
              >
                <li>Auto-inserts useMemo, useCallback, React.memo</li>
                <li>Eliminates the manual memoization burden</li>
                <li>Skips re-renders when inputs are identical</li>
                <li>Works transparently on existing React code</li>
              </ul>
            </div>
            <div>
              <h4
                style={{
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  color: "#ef4444",
                  margin: "0 0 0.75rem",
                }}
              >
                What it doesn't do
              </h4>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: "1.25rem",
                  fontSize: "0.875rem",
                  color: "#94a3b8",
                  lineHeight: 1.8,
                }}
              >
                <li>Doesn't eliminate re-renders (only skips some)</li>
                <li>Doesn't remove the virtual DOM or diffing</li>
                <li>Doesn't make update granularity finer than component-level</li>
                <li>Can't optimize impure components (falls back silently)</li>
                <li>Doesn't help with the "expensive sibling" problem</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ---- The Expensive Sibling Problem ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1rem",
            letterSpacing: "-0.025em",
          }}
        >
          The Expensive Sibling Problem
        </h2>
        <p style={{ fontSize: "1rem", color: "#94a3b8", lineHeight: 1.7, marginBottom: "1.5rem" }}>
          When a counter and an expensive list share the same parent, React re-renders both on every
          counter increment. React Compiler can't fix this because both are in the same component
          scope.
        </p>
        <ComparisonRow
          title=""
          react={`function Dashboard() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <p>{count}</p>
      <button onClick={() => setCount(c => c + 1)}>+</button>
      {/* Re-renders on every count change! */}
      <ExpensiveList />
    </div>
  );
}
// Fix: split into separate components + memo`}
          fast={`function Dashboard() {
  const count = state(0);

  return (
    <div>
      <p>{count.value}</p>
      <button onClick={() => count.value++}>+</button>
      {/* Never re-executes. Ever. */}
      <ExpensiveList />
    </div>
  );
}
// No fix needed. Only <p> text node updates.`}
        />
      </section>

      {/* ---- Code Comparisons ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "2rem",
            letterSpacing: "-0.025em",
          }}
        >
          Side-by-Side Comparisons
        </h2>

        <ComparisonRow
          title="Reactive Value"
          react={`const [count, setCount] = useState(0);
setCount(c => c + 1);
// count is scoped to this component`}
          fast={`const count = state(0);
count.value++;
// count can live at module level — share anywhere`}
        />

        <ComparisonRow
          title="Derived State"
          react={`// React 18: manual deps
const full = useMemo(
  () => \`\${first} \${last}\`, [first, last]
);

// React 19 + Compiler: auto-memoized
// but still re-evaluates on re-render
const full = \`\${first} \${last}\`;`}
          fast={`// Auto-tracked, lazy, memoized
const full = compute(
  () => \`\${user.first} \${user.last}\`
);
// Only recomputes when user.first or
// user.last actually change`}
        />

        <ComparisonRow
          title="Global State"
          react={`// Need Provider wrapping the tree
const AuthCtx = createContext(null);

function App() {
  return (
    <AuthCtx.Provider value={authState}>
      <Header />
    </AuthCtx.Provider>
  );
}

function Header() {
  const auth = useContext(AuthCtx);
}`}
          fast={`// Module-level store. No provider.
// store/auth.ts
export const auth = store({
  user: null,
  loading: true,
});

// Any component — just import
import { auth } from "~/store/auth";
function Header() {
  return <span>{auth.user?.name}</span>;
}`}
        />

        <ComparisonRow
          title="Data Fetching"
          react={`// Requires TanStack Query (external lib)
import { useQuery } from "@tanstack/react-query";

function Profile({ id }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["user", id],
    queryFn: () => fetchUser(id),
  });
}`}
          fast={`// Built-in. Module-level. Auto-refetches.
const userId = state(1);
const user = query(() =>
  fetchUser(userId.value)
);

// Change userId.value → auto-refetch
// user.data, user.loading, user.error`}
        />
      </section>

      {/* ---- Feature Matrix ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1.5rem",
            letterSpacing: "-0.025em",
          }}
        >
          Feature Matrix
        </h2>
        <div style={{ borderRadius: "0.75rem", overflow: "hidden", border: "1px solid #1e293b" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
            <thead>
              <tr style={{ background: "#0f172a" }}>
                <th
                  style={{
                    padding: "0.75rem 1rem",
                    textAlign: "left",
                    fontWeight: 600,
                    color: "#94a3b8",
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Feature
                </th>
                <th
                  style={{
                    padding: "0.75rem 1rem",
                    textAlign: "left",
                    fontWeight: 600,
                    color: "#94a3b8",
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  React 18
                </th>
                <th
                  style={{
                    padding: "0.75rem 1rem",
                    textAlign: "left",
                    fontWeight: 600,
                    color: "#94a3b8",
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  React 19 + Compiler
                </th>
                <th
                  style={{
                    padding: "0.75rem 1rem",
                    textAlign: "left",
                    fontWeight: 600,
                    color: "#38bdf8",
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Fast
                </th>
              </tr>
            </thead>
            <tbody>
              {FEATURE_MATRIX.map((row, i) => (
                <tr style={{ background: i % 2 === 0 ? "#020617" : "#0f172a" }}>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: "#e2e8f0",
                      fontWeight: 500,
                      borderBottom: "1px solid #1e293b",
                    }}
                  >
                    {row.feature}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: "#94a3b8",
                      borderBottom: "1px solid #1e293b",
                    }}
                  >
                    {row.react18}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: "#94a3b8",
                      borderBottom: "1px solid #1e293b",
                    }}
                  >
                    {row.react19}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: "#38bdf8",
                      fontWeight: 500,
                      borderBottom: "1px solid #1e293b",
                    }}
                  >
                    {row.fast}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---- Full-Stack Comparison ---- */}
      <section style={{ marginBottom: "4rem" }}>
        <h2
          style={{
            fontSize: "1.75rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1rem",
            letterSpacing: "-0.025em",
          }}
        >
          Full-Stack: Assembly vs Built-in
        </h2>
        <p style={{ fontSize: "1rem", color: "#94a3b8", lineHeight: 1.7, marginBottom: "1.5rem" }}>
          Building a full-stack app with React requires assembling multiple third-party libraries.
          Fast ships everything in one package.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
            }}
          >
            <h4
              style={{
                fontSize: "0.875rem",
                fontWeight: 600,
                color: "#94a3b8",
                margin: "0 0 1rem",
              }}
            >
              React + Next.js Stack
            </h4>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.375rem",
                fontSize: "0.8125rem",
                color: "#64748b",
              }}
            >
              <span>next (framework)</span>
              <span>react + react-dom (UI)</span>
              <span>@tanstack/react-query (data fetching)</span>
              <span>react-hook-form (forms)</span>
              <span>zustand or redux (state)</span>
              <span>next-auth or clerk (auth)</span>
              <span>prisma or drizzle (database)</span>
              <span>socket.io or ably (real-time)</span>
              <span style={{ color: "#fbbf24", marginTop: "0.5rem", fontWeight: 500 }}>
                8+ packages to configure
              </span>
            </div>
          </div>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid rgba(56,189,248,0.2)",
            }}
          >
            <h4
              style={{
                fontSize: "0.875rem",
                fontWeight: 600,
                color: "#38bdf8",
                margin: "0 0 1rem",
              }}
            >
              Fast Stack
            </h4>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.375rem",
                fontSize: "0.8125rem",
                color: "#94a3b8",
              }}
            >
              <span>fast (everything)</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>UI + reactivity</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>
                query() for data fetching
              </span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>form() for forms</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>Module-level state</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>fast/auth for auth</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>createDb for SQLite</span>
              <span style={{ color: "#475569", paddingLeft: "1rem" }}>
                live() + channel() for real-time
              </span>
              <span style={{ color: "#34d399", marginTop: "0.5rem", fontWeight: 500 }}>
                1 package. Zero config.
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ---- Fair Acknowledgment ---- */}
      <section
        style={{
          padding: "1.5rem",
          borderRadius: "0.75rem",
          background: "#0f172a",
          border: "1px solid #1e293b",
        }}
      >
        <h3 style={{ fontSize: "1.125rem", fontWeight: 600, color: "#f1f5f9", margin: "0 0 1rem" }}>
          Where React Wins
        </h3>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1rem",
            fontSize: "0.875rem",
            color: "#94a3b8",
            lineHeight: 1.7,
          }}
        >
          <div>
            <strong style={{ color: "#e2e8f0" }}>Ecosystem.</strong> React has the largest ecosystem
            of any UI library. Thousands of battle-tested components, libraries, and tools. Fast is
            new.
          </div>
          <div>
            <strong style={{ color: "#e2e8f0" }}>Community.</strong> Millions of developers, Stack
            Overflow answers, blog posts, courses. When you get stuck with React, help is
            everywhere.
          </div>
          <div>
            <strong style={{ color: "#e2e8f0" }}>Maturity.</strong> React has been in production at
            Facebook and thousands of companies for over a decade. Every edge case has been hit and
            handled.
          </div>
          <div>
            <strong style={{ color: "#e2e8f0" }}>Hiring.</strong> Finding React developers is easy.
            Finding Fast developers is currently impossible. This matters for teams.
          </div>
        </div>
      </section>
    </div>
  );
}
