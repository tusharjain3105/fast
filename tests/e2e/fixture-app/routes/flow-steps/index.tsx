import { steps } from "../../flows/steps.flow";

// PRD-150 task 4 (FR7): urls: true, run.Screen, titles, focus on step change.
export default function Steps() {
  const run = steps.use();
  return (
    <section data-testid="steps">
      <run.Screen />
      <p data-testid="steps-state">{run.state}</p>
    </section>
  );
}
