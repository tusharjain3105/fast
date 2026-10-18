const EXAMPLES = [
  {
    href: "/examples/counter",
    title: "Counter",
    primitives: "state() + compute()",
    color: "#38bdf8",
    description:
      "Increment, decrement, and derived doubled value. Proves the component body runs exactly once.",
  },
  {
    href: "/examples/todo",
    title: "Todo List",
    primitives: "store() + For + Show",
    color: "#a78bfa",
    description:
      "Add, remove, toggle todos. Filtered views with computed counts. Fine-grained array updates.",
  },
  {
    href: "/examples/form",
    title: "Form Validation",
    primitives: "form()",
    color: "#34d399",
    description: "Multi-field form with validation, dirty/touched tracking, and submit handling.",
  },
  {
    href: "/examples/search",
    title: "Live Search",
    primitives: "query() + debounce",
    color: "#fbbf24",
    description:
      "Async search with loading, error, and success states. Auto-refetches when input changes.",
  },
  {
    href: "/examples/control-flow",
    title: "Control Flow",
    primitives: "Show + For + Switch",
    color: "#f472b6",
    description: "Toggle visibility, render dynamic lists, and multi-branch conditionals.",
  },
  {
    href: "/examples/fine-grained",
    title: "Fine-Grained Reactivity",
    primitives: "state() + compute()",
    color: "#fb923c",
    description:
      "Random ID, timestamp, and render count frozen at mount — proves only signal-bound DOM nodes update.",
  },
  {
    href: "/examples/independent-signals",
    title: "Independent Signals",
    primitives: "state() + compute()",
    color: "#2dd4bf",
    description:
      "Three independent signals (temperature, city, unit). Changing one never touches DOM bound to another.",
  },
  {
    href: "/examples/peek",
    title: "peek()",
    primitives: "state.peek() + compute.peek()",
    color: "#fbbf24",
    description:
      "Read a signal without tracking it. Compare .value (tracked) vs .peek() (untracked) side-by-side with re-evaluation counters.",
  },
];

export const title = "Examples";

export default function ExamplesPage() {
  return (
    <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "4rem 1.5rem" }}>
      <h1
        style={{
          fontSize: "2.5rem",
          fontWeight: 800,
          letterSpacing: "-0.04em",
          color: "#f1f5f9",
          marginBottom: "0.75rem",
        }}
      >
        Interactive Examples
      </h1>
      <p
        style={{
          fontSize: "1.125rem",
          color: "#64748b",
          marginBottom: "3rem",
          maxWidth: "40rem",
          lineHeight: 1.7,
        }}
      >
        Each example is a live, working demo using real Fast primitives. Click any card to try it.
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
          gap: "1.25rem",
        }}
      >
        {EXAMPLES.map((ex) => (
          <a
            href={ex.href}
            style={{
              display: "block",
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              textDecoration: "none",
              color: "inherit",
              transition: "border-color 0.2s",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "0.75rem",
              }}
            >
              <h3 style={{ fontSize: "1.125rem", fontWeight: 600, color: "#f1f5f9", margin: 0 }}>
                {ex.title}
              </h3>
              <span
                style={{
                  padding: "0.2rem 0.6rem",
                  borderRadius: "9999px",
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  background: `${ex.color}15`,
                  color: ex.color,
                  border: `1px solid ${ex.color}33`,
                  letterSpacing: "0.02em",
                }}
              >
                {ex.primitives}
              </span>
            </div>
            <p style={{ fontSize: "0.875rem", color: "#94a3b8", lineHeight: 1.6, margin: 0 }}>
              {ex.description}
            </p>
          </a>
        ))}
      </div>
    </div>
  );
}
