import { Match, state, Switch } from "@fast/core";

import { wizard } from "../../flows/wizard.flow";

// PRD-150: the step comes from the visitor's run on the server's first paint (task 1),
// and the page moves it on through the handle (task 2). Task 3: other tabs follow live.
export default function FlowPage() {
  const run = wizard.use();
  const clicks = state(0);
  return (
    <section data-testid="flow-page">
      <Switch on={run.state}>
        <Match is="start">
          <h1 data-testid="flow-step">Start</h1>
          <form action={run.event("begin")} method="post">
            <input name="name" data-testid="flow-name" />
            <p data-testid="flow-error">{run.errors.name ?? ""}</p>
            <button type="submit" data-testid="flow-begin" disabled={run.pending}>
              Begin
            </button>
          </form>
        </Match>
        <Match is="details">
          <h1 data-testid="flow-step">Details for {run.view.name}</h1>
          <p data-testid="flow-bumps">bumps {run.view.bumps}</p>
          <button type="button" data-testid="flow-bump" onClick={() => run.send("bump")}>
            Bump
          </button>
          <button
            type="button"
            data-testid="flow-next"
            disabled={run.isPending("next")}
            onClick={() => run.send("next")}
          >
            Next
          </button>
        </Match>
        <Match is="review">
          <h1 data-testid="flow-step">Review {run.view.name}</h1>
          <button type="button" data-testid="flow-back" onClick={() => run.send("back")}>
            Back
          </button>
        </Match>
      </Switch>
      <p data-testid="flow-status">
        {run.pending ? "pending" : "idle"}
        {run.slow ? " still working" : ""}
      </p>
      <p data-testid="flow-pending-events">
        {run.isPending("next") ? "next" : ""}
        {run.isPending("bump") ? "bump" : ""}
      </p>
      <p data-testid="flow-error-state">{run.error ?? ""}</p>
      <p data-testid="flow-notice">{run.notice ?? ""}</p>
      <button type="button" data-testid="flow-click" onClick={() => clicks.value++}>
        clicked {clicks.value}
      </button>
    </section>
  );
}
