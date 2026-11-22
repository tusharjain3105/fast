import { strict } from "../flows/strict.flow";

// A flow step that fails deterministically: the page shows run.error once, nothing is resent.
export default function FlowStrict() {
  const run = strict.use();
  return (
    <section data-testid="flow-strict">
      <h1 data-testid="strict-step">{run.state}</h1>
      <button
        type="button"
        data-testid="strict-submit"
        onClick={() => run.send("submit", { email: "ada@example.com" })}
      >
        Submit
      </button>
      <p data-testid="strict-error">{run.error ?? ""}</p>
      <p data-testid="strict-pending">{run.pending ? "pending" : "idle"}</p>
    </section>
  );
}
