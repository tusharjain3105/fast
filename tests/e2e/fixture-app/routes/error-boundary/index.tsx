import { ErrorBoundary, state } from "@fast/core";

// PRD-95: a widget that throws while it builds, inside a boundary written in JSX.
function RiskyWidget(): Node {
  throw new Error("widget broke");
}

export default function ErrorBoundaryPage() {
  const count = state(0);

  return (
    <section data-testid="eb-page">
      <ErrorBoundary fallback={(err) => <p data-testid="eb-fallback">Caught: {err.message}</p>}>
        <RiskyWidget />
      </ErrorBoundary>
      <button type="button" data-testid="eb-inc" onClick={() => count.value++}>
        {count.value}
      </button>
    </section>
  );
}
