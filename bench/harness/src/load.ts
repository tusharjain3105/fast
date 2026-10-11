import os from "node:os";

import type { LoadRecord } from "./schema";

/** PRD-68 NFR1: no run while the 1-minute load average is above half the cores. */
export function defaultLoadThreshold(cores: number): number {
  return cores / 2;
}

export interface LoadGuardOptions {
  log: (line: string) => void;
  threshold?: number;
  cores?: number;
  /**
   * How long a reading may wait for the load to fall under the threshold. The
   * suite's own load generator raises the average too; a quiet machine sheds that
   * in well under a minute, other work on the machine does not.
   */
  cooldownMs?: number;
  pollMs?: number;
  readLoad?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface LoadGuard {
  threshold: number;
  describe: () => string;
  /** Reads the load before and after `fn`, each once it has settled or the cooldown ran out. */
  around: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  /** The two halves of `around`, for runs split across a scenario's setup and teardown. */
  begin: (label: string) => Promise<void>;
  end: (label: string) => Promise<void>;
  records: () => LoadRecord[];
  violations: () => string[];
}

export function createLoadGuard(options: LoadGuardOptions): LoadGuard {
  const cores = options.cores ?? os.cpus().length;
  const threshold = options.threshold ?? defaultLoadThreshold(cores);
  const cooldownMs = options.cooldownMs ?? 90_000;
  const pollMs = options.pollMs ?? 5_000;
  const readLoad = options.readLoad ?? ((): number => os.loadavg()[0] ?? 0);
  const sleep = options.sleep ?? ((ms: number): Promise<void> => Bun.sleep(ms));
  const records: LoadRecord[] = [];
  const violations: string[] = [];

  async function settled(): Promise<number> {
    let load = readLoad();
    for (let waited = 0; load > threshold && waited < cooldownMs; waited += pollMs) {
      await sleep(pollMs);
      load = readLoad();
    }
    return load;
  }

  function check(label: string, when: "before" | "after", load: number): void {
    if (load <= threshold) return;
    violations.push(
      `${label}: load ${load.toFixed(2)} ${when} the run, above ${threshold.toFixed(2)}`,
    );
  }

  const started = new Map<string, number>();

  async function begin(label: string): Promise<void> {
    const before = await settled();
    check(label, "before", before);
    started.set(label, before);
    options.log(`  ${label}: load ${before.toFixed(2)} before`);
  }

  async function end(label: string): Promise<void> {
    const after = await settled();
    check(label, "after", after);
    records.push({ label, before: started.get(label) ?? after, after });
    started.delete(label);
    options.log(`  ${label}: load ${after.toFixed(2)} after`);
  }

  async function around<T>(label: string, fn: () => Promise<T>): Promise<T> {
    await begin(label);
    try {
      return await fn();
    } finally {
      await end(label);
    }
  }

  return {
    threshold,
    describe: () =>
      `load guard: the 1-minute load average must be at most ${threshold.toFixed(2)} (half of ${cores} cores) before and after each framework's run, read once it settles (up to ${Math.round(cooldownMs / 1000)}s)`,
    around,
    begin,
    end,
    records: () => [...records],
    violations: () => [...violations],
  };
}
