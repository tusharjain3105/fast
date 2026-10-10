// A deliberately regressed @fast/core: every state() write spins before it notifies,
// the shape of an accidental extra walk on the write path. The default is sized to
// about 2x to 3x of a normal write; FAST_BENCH_FIXTURE_SPIN_NS sweeps other factors.
import type { State } from "@fast/core";

import { core as realCore } from "../../src/core";
import type { Core } from "../../src/core";

const SPIN_NANOSECONDS = Number(process.env.FAST_BENCH_FIXTURE_SPIN_NS ?? 3000);

function spin(): void {
  const until = Bun.nanoseconds() + SPIN_NANOSECONDS;
  while (Bun.nanoseconds() < until) {
    // busy wait
  }
}

function slowState<T>(initial: T): State<T> {
  const signal = realCore.state(initial);
  const descriptor = Object.getOwnPropertyDescriptor(signal, "value");
  const get = descriptor?.get;
  const set = descriptor?.set;
  if (get === undefined || set === undefined) throw new Error("state().value is not an accessor");
  Object.defineProperty(signal, "value", {
    configurable: true,
    enumerable: true,
    get,
    set(next: T) {
      spin();
      set.call(signal, next);
    },
  });
  return signal;
}

export const core: Core = { ...realCore, state: slowState };
