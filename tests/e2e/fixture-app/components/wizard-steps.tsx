import { wizard } from "../flows/wizard.flow";

// PRD-150: a flow reached through a component, so its page is not server-nav by itself.
export function WizardSteps() {
  return <h1 data-testid="flow-step">{wizard.use().state}</h1>;
}
