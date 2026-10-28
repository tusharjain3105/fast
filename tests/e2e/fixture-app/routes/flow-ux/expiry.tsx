import { Match, Switch } from "@fast/core";

import { uxExpiry } from "../../flows/ux.flow";

// PRD-150 task 5 (U9): left past `idle`, the run is `expired` and the page says so.
export default function UxExpiry() {
  const run = uxExpiry.use();
  return (
    <section data-testid="ux-expiry">
      <Switch on={run.state}>
        <Match is={["identify", "expired"]}>
          <h1 data-testid="ux-step">
            {run.state === "expired" ? "This sign-in expired, start again" : "Sign in"}
          </h1>
          <p data-testid="ux-identifier">{run.view.identifier ?? ""}</p>
          <form action={run.event("submit")}>
            <input name="email" data-testid="ux-email" />
            <button type="submit" data-testid="ux-submit">
              Continue
            </button>
          </form>
        </Match>
        <Match is="waiting">
          <h1 data-testid="ux-step">Waiting for {run.view.identifier}</h1>
        </Match>
      </Switch>
    </section>
  );
}
