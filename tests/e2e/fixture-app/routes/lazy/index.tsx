// PRD-69: a page whose neighbour has a module-level query. Loading this page must not
// import the neighbour's module, so its query does not run; `prefetch` fetches the
// neighbour's code on hover without running it.
export default function LazyIndex() {
  return (
    <section>
      <h1 data-testid="lazy-index">lazy index</h1>
      <a href="/lazy/other" prefetch data-testid="lazy-to-other">
        other
      </a>
      <a href="/server-nav" data-testid="lazy-to-served">
        served
      </a>
    </section>
  );
}
