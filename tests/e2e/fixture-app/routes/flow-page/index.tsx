import { Match, state, Switch } from "@fast/core";

import { wizard } from "../../flows/wizard.flow";

// PRD-150 task 1: the step comes from the visitor's run, on the server's first paint.
export default function FlowPage() {
  const run = wizard.use();
  const clicks = state(0);
  return (
    <section data-testid="flow-page">
      <Switch on={run.state}>
        <Match is="start">
          <h1 data-testid="flow-step">Start</h1>
        </Match>
        <Match is="details">
          <h1 data-testid="flow-step">Details for {run.view.name}</h1>
        </Match>
      </Switch>
      <button type="button" data-testid="flow-click" onClick={() => clicks.value++}>
        clicked {clicks.value}
      </button>
    </section>
  );
}
