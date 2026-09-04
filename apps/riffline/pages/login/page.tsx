import { compute, Show, state } from "@fast/core";

import { post, RequestFailed } from "../_ui/api";

export const title = "Sign in · Riffline";

export default function LoginPage() {
  const identifier = state("");
  const password = state("");
  const error = state<string | null>(null);
  const busy = state(false);

  async function submit(event?: Event): Promise<void> {
    // The form element is real so Enter submits and password managers see it;
    // the navigation is what we are replacing, not the semantics.
    event?.preventDefault();
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      await post("/api/auth/login", {
        identifier: identifier.value,
        password: password.value,
      });
      // A full load, so every server-rendered page picks up the new session.
      window.location.href = "/";
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not sign you in.";
    } finally {
      busy.value = false;
    }
  }

  return (
    <div>
      <h1 className="page-title">Sign in</h1>
      <p className="page-sub">
        New here? <a href="/signup">Make an account</a>.
      </p>

      <form className="card" onSubmit={submit}>
        <Show when={compute(() => error.value !== null)}>
          <p className="notice notice-error" data-testid="login-error">
            {compute(() => error.value ?? "")}
          </p>
        </Show>

        <div className="field">
          <label htmlFor="identifier">Handle or email</label>
          <input
            id="identifier"
            name="identifier"
            autoComplete="username"
            data-testid="login-identifier"
            value={identifier}
            onInput={(e: InputEvent) => {
              identifier.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            data-testid="login-password"
            value={password}
            onInput={(e: InputEvent) => {
              password.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <button type="submit" className="btn" data-testid="login-submit" disabled={busy}>
          {compute(() => (busy.value ? "Signing in…" : "Sign in"))}
        </button>
      </form>
    </div>
  );
}
