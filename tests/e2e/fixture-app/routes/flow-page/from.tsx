// PRD-150: a client navigation into the flow page goes through its server partial.
export default function FlowFrom() {
  return (
    <nav>
      <a href="/flow-page" data-testid="to-flow">
        to the flow page
      </a>
      <a href="/flow-page/indirect" data-testid="to-indirect">
        to a page reaching the flow through a component
      </a>
    </nav>
  );
}
