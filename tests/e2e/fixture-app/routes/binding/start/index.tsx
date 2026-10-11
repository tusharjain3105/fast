// PRD-59: the entry point for reaching /binding by client navigation rather
// than a server render.
export default function BindingStart() {
  return (
    <section style={{ padding: "1rem" }}>
      <a href="/binding" data-testid="to-binding">
        Binding
      </a>
    </section>
  );
}
