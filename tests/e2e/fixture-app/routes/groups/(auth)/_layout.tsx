// PRD-115: a group's layout. groups/(auth)/ adds no URL segment, so it wraps
// /groups/login and /groups/signup inside routes/_layout.tsx.
import { state, type LayoutProps } from "@fast/core";

export default function AuthLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return (
    <div data-testid="auth-layout">
      <nav style={{ display: "flex", gap: "1rem" }}>
        <a href="/groups/login" data-testid="link-group-login">
          login
        </a>
        <a href="/groups/signup" data-testid="link-group-signup">
          signup
        </a>
        <a href="/groups" data-testid="link-group-app">
          app
        </a>
      </nav>
      <button type="button" data-testid="auth-layout-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}
