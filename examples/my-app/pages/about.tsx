export default function About() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <h1 style={{ fontSize: "2.5rem", color: "#0f172a", margin: "0" }}>👤 About Us</h1>
      <p style={{ fontSize: "1.1rem", color: "#475569", lineHeight: "1.6", margin: "0" }}>
        We are passionate developers building fast, reactive web applications. Our goal is to
        demonstrate how simple it can be to establish a powerful architecture with zero
        configuration overhead using the Fast framework.
      </p>

      <div
        style={{ padding: "2rem", background: "#f1f5f9", borderRadius: "1rem", marginTop: "1rem" }}
      >
        <h2 style={{ margin: "0 0 1rem 0", fontSize: "1.25rem", color: "#334155" }}>Our Mission</h2>
        <ul
          style={{
            margin: "0",
            paddingLeft: "1.5rem",
            color: "#475569",
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
            lineHeight: "1.5",
          }}
        >
          <li>Deliver seamless Single Page Application experiences without the bloat.</li>
          <li>Utilize fine-grained reactivity to surgically update the DOM.</li>
          <li>Keep the developer experience incredibly simple and intuitive.</li>
        </ul>
      </div>
    </div>
  );
}
