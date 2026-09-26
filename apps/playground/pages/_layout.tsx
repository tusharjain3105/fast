// Root layout — mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";

export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3">
        <a href="/" className="font-semibold">
          ⚡ Fast
        </a>
        <a href="/about" className="text-sm text-muted-foreground hover:text-foreground">
          About
        </a>
        <a href="/bind" className="text-sm text-muted-foreground hover:text-foreground">
          Bind
        </a>
        <a href="/form" className="text-sm text-muted-foreground hover:text-foreground">
          Form
        </a>
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
