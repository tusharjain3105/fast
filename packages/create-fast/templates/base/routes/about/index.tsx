// About page: a minimal second route, reached via SPA navigation from Home. It reads nothing
// from the request, so `fast build` pre-renders it with no renderMode to declare.
import { routes } from "@fast/core";

export const title = "About";

export default function About() {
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
      <h1 style={{ fontSize: "2.5rem", color: "#38bdf8", margin: 0 }}>About</h1>
      <p style={{ fontSize: "1.1rem", color: "#94a3b8", margin: 0 }}>
        Built with Fast: pre-rendered at build, fine-grained hydration, no virtual DOM.
      </p>
      <a href={routes.index} style={{ color: "#38bdf8" }}>
        ← Back home
      </a>
    </main>
  );
}
