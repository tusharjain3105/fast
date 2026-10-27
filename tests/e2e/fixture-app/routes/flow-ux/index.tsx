import { Match, Switch } from "@fast/core";

import { uxCode } from "../../flows/ux.flow";

// PRD-150 task 5: U3, U6, U7 and U8 from prd-149-flows/03 on one code step.
export default function UxCode() {
  const run = uxCode.use();
  return (
    <section data-testid="ux">
      <Switch on={run.state}>
        <Match is="identify">
          <h1 data-testid="ux-step">Sign in</h1>
          <form action={run.event("submit")}>
            <input name="email" data-testid="ux-email" />
            <button type="submit" data-testid="ux-submit">
              Continue
            </button>
          </form>
        </Match>
        <Match is="otp">
          <h1 data-testid="ux-step">Enter your code</h1>
          <form action={run.event("verify")}>
            <input name="code" data-testid="ux-code" />
            <p data-testid="ux-error">{run.errors.code ?? ""}</p>
            <button type="submit" data-testid="ux-verify">
              Verify
            </button>
          </form>
          <button
            type="button"
            data-testid="ux-resend"
            disabled={!run.can("resend")}
            onClick={() => run.send("resend")}
          >
            {run.cooldown("resend") > 0 ? `Resend in ${run.cooldown("resend")}s` : "Resend"}
          </button>
          <button type="button" data-testid="ux-back" onClick={() => run.send("back")}>
            Back
          </button>
        </Match>
        <Match is="locked">
          <h1 data-testid="ux-step">Too many tries</h1>
          <p data-testid="ux-locked">Try again in {Math.ceil((run.timeLeft ?? 0) / 60)} minutes</p>
        </Match>
        <Match is="done">
          <h1 data-testid="ux-step">Signed in</h1>
        </Match>
      </Switch>
    </section>
  );
}
