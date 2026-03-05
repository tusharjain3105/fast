export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div
      style={{
        minHeight: "100vh",
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#f8fafc",
        color: "#0f172a",
      }}
    >
      <nav
        style={{
          display: "flex",
          gap: "2rem",
          padding: "1.5rem 2rem",
          background: "white",
          borderBottom: "1px solid #e2e8f0",
          boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
        }}
      >
        <a
          href="/"
          data-active="active"
          style={{ textDecoration: "none", color: "#64748b", fontWeight: "600", fontSize: "1rem" }}
        >
          Home
        </a>
        <a
          href="/about"
          data-active="active"
          style={{ textDecoration: "none", color: "#64748b", fontWeight: "600", fontSize: "1rem" }}
        >
          About Us
        </a>
        <a
          href="/blogs"
          data-active="active"
          style={{ textDecoration: "none", color: "#64748b", fontWeight: "600", fontSize: "1rem" }}
        >
          Blogs
        </a>
      </nav>
      <main style={{ maxWidth: "800px", margin: "0 auto", padding: "3rem 1.5rem" }}>
        {children}
      </main>
    </div>
  );
}
