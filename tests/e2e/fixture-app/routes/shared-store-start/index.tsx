// PRD-112: the entry point for reaching /shared-store by client navigation.
export default function SharedStoreStart() {
  return (
    <section>
      <a href="/shared-store" data-testid="to-shared-store">
        Shared store
      </a>
    </section>
  );
}
