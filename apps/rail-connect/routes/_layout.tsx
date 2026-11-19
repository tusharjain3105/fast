import "./global.css";
import type { LayoutProps } from "@fast/core";
import { z } from "zod";

// Zod 4 probes `new Function` to compile faster parsers; Fast's strict CSP refuses eval, and
// the probe shows up as a violation. Interpreted parsing is all the browser needs.
z.config({ jitless: true });

export default function RootLayout({ children }: LayoutProps): Node {
  return (
    <div
      className="min-h-screen"
      // A mark that the page is live, for end-to-end tests: Fast notes hydration only in a
      // development console line (docs/gaps.md). Set a tick later, once the page below is done.
      onMount={() => setTimeout(() => (document.documentElement.dataset.hydrated = "true"))}
    >
      <link rel="stylesheet" href="/fonts/fonts.css" />
      {children}
    </div>
  );
}
