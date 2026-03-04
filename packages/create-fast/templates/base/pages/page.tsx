import { state } from "@fast/core";

export default function Page() {
  const count = state(0);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        height: "100vh",
        fontFamily: "system-ui, sans-serif",
        background: "#0f172a",
        color: "white",
      }}
    >
      <h1 style={{ fontSize: "3rem", color: "#38bdf8" }}>⚡ Fast</h1>
      <p style={{ fontSize: "1.25rem", color: "#94a3b8" }}>Fine-grained reactivity, zero effort.</p>

      <div style={{ marginTop: "2rem" }}>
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
          Count: {count.value}
        </button>
      </div>
    </div>
  );
}
