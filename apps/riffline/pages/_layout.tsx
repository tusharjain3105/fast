import "./global.css";
import { compute, Show, state } from "@fast/core";
import { channel } from "@fast/core/client";

import { post } from "./_ui/api";
import { refreshViewer, viewer } from "./_ui/session";

const THEME_KEY = "riffline-theme";

/**
 * Applies a theme by stamping the document element.
 *
 * The stylesheet keys off `[data-theme="dark"]`, so this is the whole of the
 * switch: nothing re-renders and no component needs to know about colours.
 */
function applyTheme(theme: "light" | "dark"): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private browsing and blocked site data both throw here. The theme still
    // applies for this page; it just will not be remembered.
  }
}

function storedTheme(): "light" | "dark" {
  if (typeof window === "undefined") return "light";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* see applyTheme */
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches === true ? "dark" : "light";
}

export default function RootLayout({ children }: { children?: Node }) {
  const theme = state<"light" | "dark">("light");
  const viewers = state(0);

  if (typeof window !== "undefined") {
    theme.value = storedTheme();
    applyTheme(theme.value);
    void refreshViewer();

    // Presence, over the socket at pages/live/ws.ts. This is the traffic that
    // genuinely needs two directions; everything server-to-client goes over SSE.
    const socket = channel<{
      send: { "typing:start": { handle: string }; "typing:stop": { handle: string } };
      receive: { "presence:count": { viewers: number } };
    }>("/live");
    socket.on("presence:count", (payload) => {
      viewers.value = payload.viewers;
    });
  }

  function toggleTheme(): void {
    theme.value = theme.value === "dark" ? "light" : "dark";
    applyTheme(theme.value);
  }

  async function signOut(): Promise<void> {
    await post("/api/auth/logout");
    // A full load rather than a client navigation: signing out has to drop
    // every piece of server-rendered state on the page, not just the nav.
    window.location.href = "/";
  }

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark">R</span>
          Riffline
        </a>

        <nav className="nav">
          <a href="/" data-testid="nav-home">
            Home
          </a>
          <a href="/discover" data-testid="nav-discover">
            Discover
          </a>
          <Show when={compute(() => viewer.user?.role === "admin")}>
            <a href="/admin" data-testid="nav-admin">
              Admin
            </a>
          </Show>
        </nav>

        <span className="spacer" />

        <span
          className="riff-time"
          data-testid="presence-count"
          title="Readers connected right now"
        >
          {compute(() => (viewers.value > 0 ? `${viewers.value} here` : ""))}
        </span>

        <button
          type="button"
          className="pill"
          data-testid="theme-toggle"
          aria-label="Toggle colour theme"
          onClick={toggleTheme}
        >
          {compute(() => (theme.value === "dark" ? "☀ Light" : "☾ Dark"))}
        </button>

        <Show
          when={compute(() => viewer.user !== null)}
          fallback={
            (
              <a className="pill" href="/login" data-testid="nav-login">
                Sign in
              </a>
            ) as Node
          }
        >
          <a
            className="pill"
            href={compute(() => `/u/${viewer.user?.handle ?? ""}`)}
            data-testid="nav-me"
          >
            {compute(() => `@${viewer.user?.handle ?? ""}`)}
          </a>
          <button type="button" className="pill" data-testid="nav-logout" onClick={signOut}>
            Sign out
          </button>
        </Show>
      </header>

      <main className="main">{children}</main>
    </div>
  );
}
