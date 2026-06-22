// Root layout — mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";

export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3">
        <a href="/" className="font-semibold" data-testid="nav-home">
          ⚡ Fast Blog
        </a>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <a
            href="/new"
            className="text-muted-foreground hover:text-foreground"
            data-testid="nav-new"
          >
            Write
          </a>
          <a
            href="/drafts"
            className="text-muted-foreground hover:text-foreground"
            data-testid="nav-drafts"
          >
            Drafts
          </a>
        </div>
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
