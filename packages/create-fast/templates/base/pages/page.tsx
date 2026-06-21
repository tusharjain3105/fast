import { state } from "@fast/core";

// Home page — a fine-grained reactive counter. The component runs once; only
// the text node bound to `count` updates when you click.
export default function Page() {
  const count = state(0);

  return (
    <main
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "80vh",
        gap: "1.5rem",
      }}
    >
      <h1 style={{ fontSize: "3rem", color: "#38bdf8", margin: 0 }}>⚡ Fast</h1>
      <p style={{ fontSize: "1.25rem", color: "#94a3b8", margin: 0 }}>
        Fine-grained reactivity, zero effort.
      </p>

      <button
        type="button"
        onClick={() => count.value++}
        style={{
          padding: "0.75rem 1.5rem",
          fontSize: "1rem",
          background: "#38bdf8",
          border: "none",
          borderRadius: "0.5rem",
          color: "#0f172a",
          fontWeight: "bold",
          cursor: "pointer",
        }}
      >
        Count: {count}
      </button>

      <a href="/about" style={{ color: "#38bdf8" }}>
        Go to About →
      </a>
    </main>
  );
}
