// Root layout — mounts once and wraps every page. Only reactive expressions
// inside update; the layout shell itself never re-renders.
import type { LayoutProps } from "@fast/core";

// Wraps every page's title: "About" shows as "About | Fast App". create-fast puts
// your app's name here.
export const titleTemplate = "%s | Fast App";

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
        <a href="/" style={{ color: "#38bdf8", textDecoration: "none" }}>
          Home
        </a>
        <a href="/about" style={{ color: "#38bdf8", textDecoration: "none" }}>
          About
        </a>
        {/* fast:nav */}
      </nav>
      {children}
    </div>
  );
}
