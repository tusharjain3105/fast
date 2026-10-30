import { compute, Match, searchParam, Show, Switch } from "@fast/core";

import { login } from "../../flows/login.flow";
import { Card, inputClass, Label } from "../../ui/primitives";
import { Button } from "../../ui/primitives/button";

export const title = "Sign in";

// Only a path on this site: an absolute or protocol-relative URL here would be an open redirect.
function safeNext(value: string | null): string {
  return value !== null && value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

function FieldError(props: { text: JSX.MaybeReactive<string | undefined> }): Node {
  return (
    <p role="alert" className="min-h-5 text-sm text-wl">
      {props.text}
    </p>
  ) as Node;
}

// The server renders the visitor's current step, so a refresh lands where they were. Every
// form also works without JavaScript: it posts, and the redirect shows the next step.
export default function Login(): Node {
  const run = login.use();
  const next = compute(() => safeNext(searchParam("next").value));

  return (
    <Card className="grid gap-5 p-6" aria-busy={run.pending}>
      <Switch on={run.state}>
        <Match is={["identify", "expired", "cancelled"]}>
          <section className="grid gap-4">
            <div className="grid gap-1">
              <h1 className="font-display text-3xl font-bold">Sign in or sign up</h1>
              <p className="text-sm text-muted">
                New here? Enter your mobile number and we will create your account.
              </p>
            </div>
            <form action={run.event("submit")} className="grid gap-2">
              <Label for="identifier">Mobile number or email</Label>
              <input
                id="identifier"
                name="identifier"
                autocomplete="username"
                inputmode="tel"
                className={inputClass}
              />
              <FieldError text={compute(() => run.errors.identifier)} />
              <Button type="submit" size="lg" disabled={run.isPending("submit")}>
                Continue
              </Button>
            </form>
          </section>
        </Match>

        <Match is="create">
          <section className="grid gap-4">
            <div className="grid gap-1">
              <h1 className="font-display text-3xl font-bold">Create your account</h1>
              <p className="text-sm text-muted">
                For {run.view.mobile}. We will text a code to confirm the number.
              </p>
            </div>
            <form action={run.event("submit")} className="grid gap-2">
              <Label for="name">Full name</Label>
              <input id="name" name="name" autocomplete="name" className={inputClass} />
              <Label for="new-password">Choose a password</Label>
              <input
                id="new-password"
                name="password"
                type="password"
                autocomplete="new-password"
                className={inputClass}
              />
              <FieldError text={compute(() => run.errors.name ?? run.errors.password)} />
              <Button type="submit" size="lg" disabled={run.isPending("submit")}>
                Create account
              </Button>
            </form>
            <form action={run.event("back")}>
              <Button type="submit" variant="ghost">
                Use another number
              </Button>
            </form>
          </section>
        </Match>

        <Match is="password">
          <section className="grid gap-4">
            <div className="grid gap-1">
              <h1 className="font-display text-3xl font-bold">
                Welcome back{run.view.name === null ? "" : `, ${run.view.name.split(" ")[0]}`}
              </h1>
              <p className="text-sm text-muted">Signing in as {run.view.mobile}.</p>
            </div>
            <form action={run.event("submit")} className="grid gap-2">
              <Label for="password">Password</Label>
              <input
                id="password"
                name="password"
                type="password"
                autocomplete="current-password"
                className={inputClass}
              />
              <FieldError text={compute(() => run.errors.password)} />
              <Button type="submit" size="lg" disabled={run.isPending("submit")}>
                Sign in
              </Button>
            </form>
            <div className="flex flex-wrap gap-2">
              <form action={run.event("useOtp")}>
                <Button type="submit" variant="secondary">
                  Text me a code instead
                </Button>
              </form>
              <form action={run.event("back")}>
                <Button type="submit" variant="ghost">
                  Use another number
                </Button>
              </form>
            </div>
          </section>
        </Match>

        <Match is="otp">
          <section className="grid gap-4">
            <div className="grid gap-1">
              <h1 className="font-display text-3xl font-bold">Enter the code</h1>
              <p className="text-sm text-muted">
                We sent a 6-digit code to {run.view.mobile}. It works for 10 minutes.
              </p>
            </div>
            <form action={run.event("verify")} className="grid gap-2">
              <Label for="code">6-digit code</Label>
              <input
                id="code"
                name="code"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength={6}
                className={`${inputClass} tabular font-mono text-2xl tracking-[0.4em]`}
              />
              <FieldError text={compute(() => run.errors.code)} />
              <Button type="submit" size="lg" disabled={run.isPending("verify")}>
                Verify
              </Button>
            </form>
            <div className="flex flex-wrap gap-2">
              <form action={run.event("resend")}>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={compute(() => !run.can("resend"))}
                >
                  {compute(() =>
                    run.cooldown("resend") > 0
                      ? `Resend in ${run.cooldown("resend")}s`
                      : "Send a new code",
                  )}
                </Button>
              </form>
              <form action={run.event("back")}>
                <Button type="submit" variant="ghost">
                  Use another number
                </Button>
              </form>
            </div>
          </section>
        </Match>

        <Match is="locked">
          <section className="grid gap-2">
            <h1 className="font-display text-3xl font-bold">Too many tries</h1>
            <p role="alert" className="text-sm text-muted">
              Sign-in for {run.view.mobile} is paused for 15 minutes. Your account is safe.
            </p>
          </section>
        </Match>

        <Match is="done">
          <section
            className="grid gap-3"
            onMount={() => {
              window.location.assign(next.peek());
            }}
          >
            <h1 className="font-display text-3xl font-bold">You are signed in</h1>
            <a href={next} className="font-semibold text-primary underline">
              Continue
            </a>
          </section>
        </Match>
      </Switch>

      <p className="text-sm text-muted" aria-live="polite">
        {compute(() => (run.slow ? "Still working..." : (run.notice ?? "")))}
      </p>
      <Show when={compute(() => run.error === "offline")}>
        <p role="alert" className="text-sm text-wl">
          You are offline.{" "}
          <button type="button" className="underline" onClick={() => run.retry()}>
            Try again
          </button>
        </p>
      </Show>
    </Card>
  );
}
