import { Match, Show, Switch } from "@fast/core";

import { login } from "../../flows/login.flow";
import { mailReady } from "../../lib/accounts.server";
import { Button } from "../_ui/button";
import { inputClass } from "../_ui/input";
import type { LoaderArgs, PageProps } from "./$types";

export const title = "Sign in";

// Whether this site can email codes: without a mail transport the code path is not offered.
export async function loader(_args: LoaderArgs): Promise<{ codes: boolean }> {
  return { codes: mailReady() };
}

// The server renders the visitor's current step, so a refresh lands where they were. Every
// form also works without JavaScript: it posts, and the redirect shows the next step.
export default function Login({ data }: PageProps<typeof loader>) {
  const run = login.use();

  return (
    <div className="mx-auto max-w-sm space-y-4" aria-busy={run.pending} data-testid="login">
      <Switch on={run.state}>
        <Match is={["identify", "done", "expired"]}>
          <section className="space-y-4">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="login-step">
              Sign in
            </h1>
            <p className="text-sm text-muted-foreground" data-testid="login-expired">
              {run.state === "expired"
                ? `This sign-in expired, start again${run.view.identifier ? ` (${run.view.identifier})` : ""}.`
                : "New here? Enter your email and we will create your account."}
            </p>
            <form action={run.event("submit")} className="space-y-3">
              <input
                name="email"
                type="email"
                autocomplete="username"
                placeholder="you@example.com"
                className={inputClass}
                data-testid="login-email"
              />
              <p className="text-sm text-red-500" data-testid="login-error">
                {run.errors.email ?? ""}
              </p>
              <Button type="submit" disabled={run.isPending("submit")} data-testid="login-continue">
                Continue
              </Button>
            </form>
          </section>
        </Match>

        <Match is="create">
          <section className="space-y-4">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="login-step">
              Create your account
            </h1>
            <p className="text-sm text-muted-foreground">
              No account uses {run.view.identifier} yet. Choose a password to create one.
            </p>
            <form action={run.event("submit")} className="space-y-3">
              <input
                name="password"
                type="password"
                autocomplete="new-password"
                placeholder="Password (6+ chars)"
                className={inputClass}
                data-testid="login-password"
              />
              <p className="text-sm text-red-500" data-testid="login-error">
                {run.errors.password ?? ""}
              </p>
              <Button type="submit" disabled={run.isPending("submit")} data-testid="login-create">
                Create account
              </Button>
            </form>
            <form action={run.event("back")}>
              <Button type="submit" variant="ghost" data-testid="login-back">
                Use another email
              </Button>
            </form>
          </section>
        </Match>

        <Match is="password">
          <section className="space-y-4">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="login-step">
              Enter your password
            </h1>
            <p className="text-sm text-muted-foreground">Signing in as {run.view.identifier}.</p>
            <form action={run.event("submit")} className="space-y-3">
              <input
                name="password"
                type="password"
                autocomplete="current-password"
                placeholder="Password"
                className={inputClass}
                data-testid="login-password"
              />
              <p className="text-sm text-red-500" data-testid="login-error">
                {run.errors.password ?? ""}
              </p>
              <Button type="submit" disabled={run.isPending("submit")} data-testid="login-signin">
                Sign in
              </Button>
            </form>
            <div className="flex gap-3">
              {data.codes ? (
                <form action={run.event("useOtp")}>
                  <Button type="submit" variant="outline" data-testid="login-use-code">
                    Email me a code instead
                  </Button>
                </form>
              ) : null}
              <form action={run.event("back")}>
                <Button type="submit" variant="ghost" data-testid="login-back">
                  Use another email
                </Button>
              </form>
            </div>
          </section>
        </Match>

        <Match is="otp">
          <section className="space-y-4">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="login-step">
              Check your email
            </h1>
            <p className="text-sm text-muted-foreground">
              We sent a 6-digit code to {run.view.identifier}. It works for 10 minutes.
            </p>
            <form action={run.event("verify")} className="space-y-3">
              <input
                name="code"
                inputmode="numeric"
                autocomplete="one-time-code"
                placeholder="123456"
                className={inputClass}
                data-testid="login-code"
              />
              <p className="text-sm text-red-500" data-testid="login-error">
                {run.errors.code ?? ""}
              </p>
              <Button type="submit" disabled={run.isPending("verify")} data-testid="login-verify">
                Verify
              </Button>
            </form>
            <div className="flex gap-3">
              <form action={run.event("resend")}>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={!run.can("resend")}
                  data-testid="login-resend"
                >
                  {run.cooldown("resend") > 0
                    ? `Resend in ${run.cooldown("resend")}s`
                    : "Send a new code"}
                </Button>
              </form>
              <form action={run.event("back")}>
                <Button type="submit" variant="ghost" data-testid="login-back">
                  Use another email
                </Button>
              </form>
            </div>
          </section>
        </Match>

        <Match is="locked">
          <section className="space-y-4">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="login-step">
              Too many tries
            </h1>
            <p className="text-sm text-muted-foreground" data-testid="login-locked">
              Sign-in for {run.view.identifier} is paused. Try again in{" "}
              {Math.max(1, Math.ceil((run.timeLeft ?? 0) / 60))} minutes.
            </p>
          </section>
        </Match>
      </Switch>

      <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="login-status">
        {run.slow ? "Still working..." : ""}
        {run.notice ?? ""}
      </p>
      <Show when={run.error === "offline"}>
        <p className="text-sm text-red-500" data-testid="login-offline">
          You are offline.{" "}
          <button type="button" className="underline" onClick={() => run.retry()}>
            Try again
          </button>
        </p>
      </Show>
      <Show when={run.error === "refused" || run.error === "unauthorized"}>
        <p className="text-sm text-red-500" data-testid="login-refused">
          That did not work. Reload the page and try again.
        </p>
      </Show>
      {/* A step that fails the same way every time is not resent. */}
      <Show when={run.error === "server-error"}>
        <p className="text-sm text-red-500" data-testid="login-server-error">
          Something went wrong on our side. Try again in a moment.
        </p>
      </Show>
    </div>
  );
}
