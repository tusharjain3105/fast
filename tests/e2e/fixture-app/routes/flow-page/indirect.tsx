import { WizardSteps } from "../../components/wizard-steps";

// PRD-150: without export const navigation = "server", a client navigation here has
// no server state for the flow, and the handle says so.
export default function FlowIndirect() {
  return <WizardSteps />;
}
