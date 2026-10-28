// Root layout - mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";
import type { LayoutProps } from "@fast/core";

// NOTE: reactive bindings inside a depth-0 layout don't currently update after
// hydration (page-level bindings do - see the article/like reactivity). Until that
// framework gap is closed, the auth-aware nav is toggled imperatively here: the SSR
// DOM is already present, so after fetching /api/auth/me we set classes/text directly.
// (Login/logout do full page loads, so this runs fresh on every navigation.)
const GUEST_CLS = "text-muted-foreground hover:text-foreground";
if (typeof window !== "undefined") {
  const init = (): void => {
    // Reflect auth state in the nav.
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user: { email: string } | null }) => {
        const authed = d.user !== null;
        const set = (sel: string, cls: string) => {
          const el = document.querySelector(sel);
          if (el) el.className = cls;
        };
        set('[data-testid="nav-authed"]', authed ? "flex items-center gap-4" : "hidden");
        set('[data-testid="nav-login"]', authed ? "hidden" : GUEST_CLS);
        const u = document.querySelector('[data-testid="nav-user"]');
        if (u && authed) u.textContent = d.user?.email ?? "";
      })
      .catch(() => {});

    // Wire logout imperatively (layout events don't hydrate yet).
    document.querySelector('[data-testid="logout-btn"]')?.addEventListener("click", async () => {
      // A JSON body: a bodyless post would need the CSRF token (PRD-78), JSON never does.
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      window.location.href = "/";
    });
  };
  if (document.readyState !== "loading") init();
  else document.addEventListener("DOMContentLoaded", init);
}

export default function RootLayout({ children }: LayoutProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3 text-sm">
        <a href="/" className="font-semibold" data-testid="nav-home">
          ⚡ Fast Blog
        </a>
        <div className="ml-auto flex items-center gap-4">
          {/* Guest (default) - hidden once authed */}
          <a href="/login" className={GUEST_CLS} data-testid="nav-login">
            Sign in
          </a>
          {/* Authed - hidden by default, shown after /api/auth/me resolves */}
          <span className="hidden" data-testid="nav-authed">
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
            <span className="text-muted-foreground" data-testid="nav-user"></span>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              data-testid="logout-btn"
            >
              Logout
            </button>
          </span>
        </div>
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
