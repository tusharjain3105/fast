// Root layout: mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";
import { type LayoutProps, routes } from "@fast/core";

// The server marks the current page's link aria-current="page", and the browser moves the mark
// as you navigate, so the aria-[current=page] classes highlight where you are.
const navLinkClass =
  "text-sm text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

export default function RootLayout({ children }: LayoutProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3">
        <a href={routes.index} className="font-semibold">
          ⚡ Fast
        </a>
        <a href={routes.about.index} className={navLinkClass}>
          About
        </a>
        {/* fast:nav */}
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
