import { Match, Switch } from "@fast/core";

import { signin } from "../../flows/signin.flow";

// PRD-150 task 4 (U12): a sign-in that emails a link alongside the code.
export default function SignIn() {
  const run = signin.use();
  return (
    <section data-testid="signin">
      <Switch on={run.state}>
        <Match is="identify">
          <h1 data-testid="signin-step">Sign in</h1>
          <form action={run.event("submit")}>
            <input name="email" data-testid="signin-email" />
            <select name="mode" data-testid="signin-mode">
              <option value="continue-here">continue-here</option>
              <option value="code">code</option>
              <option value="approve">approve</option>
            </select>
            <button type="submit" data-testid="signin-submit">
              Continue
            </button>
          </form>
        </Match>
        <Match is="otp">
          <h1 data-testid="signin-step">Check your email</h1>
          <form action={run.event("verify")}>
            <input name="code" data-testid="signin-code" />
            <p data-testid="signin-error">{run.errors.code ?? ""}</p>
            <button type="submit" data-testid="signin-verify">
              Verify
            </button>
          </form>
        </Match>
        <Match is="locked">
          <h1 data-testid="signin-step">Account secured</h1>
        </Match>
        <Match is="done">
          <h1 data-testid="signin-step">Signed in</h1>
        </Match>
      </Switch>
      <p data-testid="signin-notice">{run.notice ?? ""}</p>
    </section>
  );
}
