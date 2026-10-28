import { Match, Switch } from "@fast/core";

import { wizard } from "../../flows/wizard.flow";

// PRD-150 task 3 (FR4): every step by a plain form, so the page works with JavaScript off.
export default function FlowForms() {
  const run = wizard.use();
  return (
    <section data-testid="flow-forms">
      <Switch on={run.state}>
        <Match is="start">
          <h1 data-testid="flow-step">Start</h1>
          <form action={run.event("begin")}>
            <input name="name" data-testid="flow-name" />
            <p data-testid="flow-error">{run.errors.name ?? ""}</p>
            <button type="submit" data-testid="flow-begin">
              Begin
            </button>
          </form>
        </Match>
        <Match is="details">
          <h1 data-testid="flow-step">Details for {run.view.name}</h1>
          <p data-testid="flow-bumps">bumps {run.view.bumps}</p>
          <form action={run.event("bump")}>
            <button type="submit" data-testid="flow-bump">
              Bump
            </button>
          </form>
          <form action={run.event("next")}>
            <button type="submit" data-testid="flow-next">
              Next
            </button>
          </form>
        </Match>
        <Match is="review">
          <h1 data-testid="flow-step">Review {run.view.name}</h1>
          <form action={run.event("back")}>
            <button type="submit" data-testid="flow-back">
              Back
            </button>
          </form>
        </Match>
      </Switch>
      <p data-testid="flow-notice">{run.notice ?? ""}</p>
    </section>
  );
}
