// Root layout — mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";
import type { LayoutProps } from "@fast/core";

// Wraps every page's title: "About" shows as "About | Fast App". create-fast puts
// your app's name here.
export const titleTemplate = "%s | Fast App";

export default function RootLayout({ children }: LayoutProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3">
        <a href="/" className="font-semibold">
          ⚡ Fast
        </a>
        <a href="/about" className="text-sm text-muted-foreground hover:text-foreground">
          About
        </a>
        {/* fast:nav */}
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
