import { compute, Show, state } from "@fast/core";

import { MAX_HANDLE_LENGTH, MIN_HANDLE_LENGTH, MIN_PASSWORD_LENGTH } from "../../domain/limits";
import { post, RequestFailed } from "../_ui/api";

export const title = "Join · Riffline";

export default function SignupPage() {
  const handle = state("");
  const email = state("");
  const displayName = state("");
  const password = state("");
  const error = state<string | null>(null);
  const busy = state(false);

  async function submit(event?: Event): Promise<void> {
    event?.preventDefault();
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      await post("/api/auth/signup", {
        handle: handle.value,
        email: email.value,
        displayName: displayName.value,
        password: password.value,
      });
      window.location.href = "/";
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not create that account.";
    } finally {
      busy.value = false;
    }
  }

  return (
    <div>
      <h1 className="page-title">Join Riffline</h1>
      <p className="page-sub">
        Already have an account? <a href="/login">Sign in</a>.
      </p>

      <form className="card" onSubmit={submit}>
        <Show when={compute(() => error.value !== null)}>
          <p className="notice notice-error" data-testid="signup-error">
            {compute(() => error.value ?? "")}
          </p>
        </Show>

        <div className="field">
          <label htmlFor="handle">
            Handle ({MIN_HANDLE_LENGTH}-{MAX_HANDLE_LENGTH} characters, letters, digits and
            underscores)
          </label>
          <input
            id="handle"
            data-testid="signup-handle"
            value={handle}
            onInput={(e: InputEvent) => {
              handle.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="displayName">Display name</label>
          <input
            id="displayName"
            data-testid="signup-name"
            value={displayName}
            onInput={(e: InputEvent) => {
              displayName.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            data-testid="signup-email"
            value={email}
            onInput={(e: InputEvent) => {
              email.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="new-password">Password (at least {MIN_PASSWORD_LENGTH} characters)</label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            data-testid="signup-password"
            value={password}
            onInput={(e: InputEvent) => {
              password.value = (e.target as HTMLInputElement).value;
            }}
          />
        </div>

        <button type="submit" className="btn" data-testid="signup-submit" disabled={busy}>
          {compute(() => (busy.value ? "Creating…" : "Create account"))}
        </button>
      </form>
    </div>
  );
}
