// PRD-112: the entry point for reaching /shared-store by client navigation.
// PRD-114: and /optional-chain.
export default function SharedStoreStart() {
  return (
    <section>
      <a href="/shared-store" data-testid="to-shared-store">
        Shared store
      </a>
      <a href="/optional-chain" data-testid="to-optional-chain">
        Optional chain
      </a>
    </section>
  );
}
