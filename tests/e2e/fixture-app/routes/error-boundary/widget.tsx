import { compute, ErrorBoundary, state, url } from "@fast/core";

// PRD-95: the user's widget, which throws from a compute after a click. `?start=`
// and `?next=` pin the rolls so the e2e is deterministic; without them it rolls.
function roll(pinned: string | undefined): number {
  return pinned === undefined ? Math.floor(Math.random() * 100) : Number(pinned);
}

function RiskyWidget(): Node {
  const age = state(roll(url.query.start));
  const label = compute(() => {
    if (age.value < 18) throw new Error(`Too young: ${age.value}`);
    return `Age ${age.value}`;
  });

  return (
    <div>
      <p data-testid="widget-age">{label}</p>
      <button
        type="button"
        data-testid="widget-change"
        onClick={() => (age.value = roll(url.query.next))}
      >
        Change
      </button>
    </div>
  );
}

export default function ErrorBoundaryWidgetPage() {
  return (
    <section data-testid="widget-page">
      <ErrorBoundary
        fallback={(err, reset) => (
          <div>
            <p data-testid="widget-fallback">Caught: {err.message}</p>
            <button type="button" data-testid="widget-reset" onClick={reset}>
              Try again
            </button>
          </div>
        )}
      >
        <RiskyWidget />
      </ErrorBoundary>
    </section>
  );
}
