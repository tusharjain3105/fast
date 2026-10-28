import { state } from "@fast/core";

import { greet, roundTrip } from "../../server/riffs.server";

// PRD-47 — exercises a server function from the browser. The import above is a
// .server module, so what actually reaches the client is an id and a caller.
//
// It sits outside routes/ because the framework refuses to serve a .server file
// from inside it: everything under routes/ is a route, and the two conventions
// collide. Colocating a server function beside the page that uses it is the
// obvious thing to reach for, so this is recorded in the solution note.
export default function RpcPage() {
  const said = state("(not called)");
  const carried = state("(not called)");
  const failure = state("(no error)");

  return (
    <div>
      <h1 data-testid="rpc-result">{said.value}</h1>
      <p data-testid="rpc-types">{carried.value}</p>
      <p data-testid="rpc-error">{failure.value}</p>

      <button
        data-testid="rpc-call"
        onClick={async () => {
          said.value = await greet("ada");
        }}
      >
        Call
      </button>

      <button
        data-testid="rpc-types-call"
        onClick={async () => {
          const out = await roundTrip(new Date("2026-09-14T00:00:00.000Z"), new Set(["x", "y"]));
          carried.value = `${out.at instanceof Date}:${out.tags instanceof Set}:${"note" in out}`;
        }}
      >
        Types
      </button>

      <button
        data-testid="rpc-fail"
        onClick={async () => {
          try {
            const { boom } = await import("../../server/riffs.server");
            await boom();
            failure.value = "(no error)";
          } catch (error) {
            failure.value = error instanceof Error ? error.message : String(error);
          }
        }}
      >
        Fail
      </button>
    </div>
  );
}
