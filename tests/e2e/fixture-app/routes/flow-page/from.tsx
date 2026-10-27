// PRD-150: a client navigation into the flow page goes through its server partial.
export default function FlowFrom() {
  return (
    <a href="/flow-page" data-testid="to-flow">
      to the flow page
    </a>
  );
}
