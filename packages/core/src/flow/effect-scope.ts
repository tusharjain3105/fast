// Which effect is running, for code an effect calls without passing its context along
// (devMail.send() records the run it was sent from).

import { AsyncLocalStorage } from "node:async_hooks";

export interface EffectScope {
  readonly runId: string;
  readonly flow: string;
  readonly effect: string;
  readonly key: string;
}

const scope = new AsyncLocalStorage<EffectScope>();

export function runInEffectScope<T>(current: EffectScope, fn: () => T): T {
  return scope.run(current, fn);
}

/** The effect running now, or null outside one. */
export function currentEffect(): EffectScope | null {
  return scope.getStore() ?? null;
}
