// Root layout — mounts once and wraps every page. Only reactive expressions
// inside update; the layout shell itself never re-renders.
import { type LayoutProps, routes } from "@fast/core";

export default function RootLayout({ children }: LayoutProps) {
  return (
    <div
      style={{
        minHeight: "100vh",
        margin: 0,
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#0f172a",
        color: "white",
      }}
    >
      <nav
        style={{
          display: "flex",
          gap: "1rem",
          padding: "1rem 1.5rem",
          borderBottom: "1px solid #1e293b",
        }}
      >
        <a href={routes.index} style={{ color: "#38bdf8", textDecoration: "none" }}>
          Home
        </a>
        <a href={routes.about.index} style={{ color: "#38bdf8", textDecoration: "none" }}>
          About
        </a>
        {/* fast:nav */}
      </nav>
      {children}
    </div>
  );
}
