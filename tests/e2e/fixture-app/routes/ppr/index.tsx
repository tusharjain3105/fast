// PPR: a cached shell with one <Dynamic> hole rendered per request.
import { Dynamic, state, url } from "@fast/core";

export const renderMode = "ppr";

// Set by the hole's body. Read by a sibling after the hole, so the shell records
// whether the hole was built while the shell rendered (PRD-101).
let holeRan = false;

function Greeting(): Node {
  holeRan = true;  // Request-only: the shell is cached per path, so a query never belongs in it.
  const who = url.query.who ?? "nobody";
  const clicks = state(0);
  return (
    <div data-testid="ppr-hole">
      <p data-testid="ppr-who">{`hello ${who}`}</p>
      <button type="button" data-testid="ppr-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </div>
  );
}

export default function PprPage() {
  return (
    <section data-testid="ppr-page">
      <h1>PPR</h1>
      <Dynamic fallback={<p data-testid="ppr-fallback">Loading greeting</p>}>
        <Greeting />
      </Dynamic>
      <p data-testid="ppr-hole-ran">{`hole ran: ${String(holeRan)}`}</p>
    </section>
  );
}
