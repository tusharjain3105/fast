// Root layout: mounts once and wraps every page. Imports the Tailwind stylesheet.
import "./global.css";
import { type LayoutProps, routes, Show, state } from "@fast/core";

// The server marks the current page's link aria-current="page", and the browser moves the mark
// as you navigate, so the aria-[current=page] classes highlight where you are.
const navLinkClass =
  "text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

export default function RootLayout({ children }: LayoutProps) {
  // Who is signed in is asked in the browser, once the layout is on the page: a layout renders
  // on the server for every visitor alike, so the nav starts as a guest's. Signing in and out
  // load a whole page, so this runs again each time.
  const email = state<string | null>(null);

  async function loadUser(): Promise<void> {
    try {
      const res = await fetch("/api/auth/me");
      const body = (await res.json()) as { user: { email: string } | null };
      email.value = body.user?.email ?? null;
    } catch {
      // Offline or a server error: the nav stays a guest's.
    }
  }

  async function logout(): Promise<void> {
    // A JSON body: a bodyless post would need the CSRF token (PRD-78), JSON never does.
    // Reload either way: if the request failed, the reloaded nav shows who is still signed in.
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => undefined);
    window.location.href = routes.index;
  }

  return (
    <div className="min-h-screen bg-background text-foreground" onMount={() => void loadUser()}>
      <nav className="flex items-center gap-4 border-b border-border px-6 py-3 text-sm">
        <a href={routes.index} className="font-semibold" data-testid="nav-home">
          ⚡ Fast Blog
        </a>
        <a href={routes.about} className={navLinkClass} data-testid="nav-about">
          About
        </a>
        <div className="ml-auto flex items-center gap-4">
          <Show
            when={email.value !== null}
            fallback={
              <a href={routes.login.index} className={navLinkClass} data-testid="nav-login">
                Sign in
              </a>
            }
          >
            <span className="flex items-center gap-4" data-testid="nav-authed">
              <a href={routes.new.index} className={navLinkClass} data-testid="nav-new">
                Write
              </a>
              <a href={routes.drafts.index} className={navLinkClass} data-testid="nav-drafts">
                Drafts
              </a>
              <span className="text-muted-foreground" data-testid="nav-user">
                {email}
              </span>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                data-testid="logout-btn"
                onClick={() => void logout()}
              >
                Logout
              </button>
            </span>
          </Show>
        </div>
      </nav>
      <main className="mx-auto max-w-2xl px-6 py-10">{children}</main>
    </div>
  );
}
