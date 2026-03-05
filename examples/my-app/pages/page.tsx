export default function Home() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "2rem",
        alignItems: "center",
        textAlign: "center",
        marginTop: "4rem",
      }}
    >
      <h1 style={{ fontSize: "3.5rem", color: "#0f172a", margin: "0", letterSpacing: "-0.02em" }}>
        Minimal <span style={{ color: "#38bdf8" }}>Blogging App</span>
      </h1>
      <p
        style={{
          fontSize: "1.25rem",
          color: "#64748b",
          maxWidth: "600px",
          margin: "0",
          lineHeight: "1.6",
        }}
      >
        A lightning-fast, highly reactive blog built with the new Fast framework to showcase
        routing, global state, and SPA capabilities.
      </p>
      <div style={{ marginTop: "2rem" }}>
        <a
          href="/blogs"
          style={{
            display: "inline-block",
            padding: "0.875rem 2rem",
            background: "#0f172a",
            color: "white",
            textDecoration: "none",
            borderRadius: "9999px",
            fontWeight: "600",
            fontSize: "1.1rem",
            boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)",
          }}
        >
          Read the Blog
        </a>
      </div>
    </div>
  );
}
