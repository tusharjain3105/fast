// PRD-93: a server-rendered page whose target shares its id with /hash, so a scroll
// that ran before the partial arrived would land on the old page's element.
export const navigation = "server";

export default function HashServerPage() {
  return (
    <div data-testid="hash-server-page">
      <section style={{ height: "3000px" }} />
      <h2 id="second" data-testid="hash-server-target">
        Server second
      </h2>
      <section style={{ height: "2000px" }} />
    </div>
  );
}
