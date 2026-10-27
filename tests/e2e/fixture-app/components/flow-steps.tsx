import type { FlowHandle } from "@fast/core/flow";

// PRD-150 task 4 (FR7): the steps flow's screens. Imported by the flow file, which stays
// on the server; the client build imports them from here.
type Run = FlowHandle<string, { name: string }, Record<string, unknown>>;

export function NameStep({ run }: { run: Run }) {
  return (
    <div>
      <h1 data-testid="steps-heading">What is your name?</h1>
      <form action={run.event("next")}>
        <input name="name" data-testid="steps-name" />
        <button type="submit" data-testid="steps-next">
          Next
        </button>
      </form>
    </div>
  );
}

export function ConfirmStep({ run }: { run: Run }) {
  return (
    <div>
      <h2 data-testid="steps-heading">Confirm {run.view.name}</h2>
      <button type="button" data-testid="steps-finish" onClick={() => run.send("finish")}>
        Finish
      </button>
    </div>
  );
}

export function FinishedStep() {
  return <h2 data-testid="steps-heading">Finished</h2>;
}
