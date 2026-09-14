// PRD-47 — the server side of the RPC e2e fixture.
//
// Two wrapped exports and one that is not, because the interesting assertion is
// that the unwrapped one is unreachable from the browser and its body does not
// reach the bundle.

import { rpc } from "@fast/core/server";

export const greet = rpc(async (name: string) => `hello ${name}, from the server`);

export const roundTrip = rpc(async (at: Date, tags: Set<string>) => ({
  at,
  tags,
  note: undefined,
}));

export const boom = rpc(async () => {
  throw new Error("the riff table is on fire");
});

// Deliberately not wrapped. A helper beside a server function must not become
// an endpoint, and this marker must not appear in a client bundle.
export function secretHelper(): string {
  return "SECRET_HELPER_MARKER_MUST_NOT_SHIP";
}
