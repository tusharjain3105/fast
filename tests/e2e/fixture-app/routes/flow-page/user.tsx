import { profile } from "../../flows/profile.flow";

// PRD-150 (10a): a per user flow opened while signed out.
export default function FlowUser() {
  const run = profile.use();
  return (
    <section>
      <h1 data-testid="flow-step">{run.state}</h1>
      <button type="button" data-testid="flow-start" onClick={() => run.send("start")}>
        Start
      </button>
      <p data-testid="flow-error-state">{run.error ?? ""}</p>
    </section>
  );
}
