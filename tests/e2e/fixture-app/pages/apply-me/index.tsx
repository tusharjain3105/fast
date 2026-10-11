// PRD-82: a page Speed can make static. The spec applies the change and restores
// this file afterwards, so it must stay exactly like this in git.
export default function ApplyMe() {
  return <p data-testid="apply-me">Nothing here reads the request.</p>;
}
