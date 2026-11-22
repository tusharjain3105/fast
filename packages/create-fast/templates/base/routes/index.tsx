import { routes, state } from "@fast/core";

// Home page. The component runs once; only the text nodes that read `count` and
// `name` update. `bind:value={name}` binds the input both ways: typing writes the signal.
// State created in here starts fresh on each visit; create it above the component to keep
// its value when you navigate away and back.
export const title = "Home";

export default function Page() {
  const count = state(0);
  const name = state("World");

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
      <p style={{ fontSize: "1.5rem", margin: 0 }}>Hello, {name}!</p>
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

      <input
        bind:value={name}
        placeholder="Type your name"
        style={{
          padding: "0.5rem 0.75rem",
          fontSize: "1rem",
          borderRadius: "0.5rem",
          border: "1px solid #334155",
          background: "#1e293b",
          color: "white",
        }}
      />

      <a href={routes.about.index} style={{ color: "#38bdf8" }}>
        Go to About →
      </a>
    </main>
  );
}
