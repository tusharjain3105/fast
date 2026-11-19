// PRD-153's cost ledger: server CPU per request, read from `ps` for the server's process tree.
// Throughput needs a quiet machine; CPU time spent per request does not, which is why the
// ledger measures it (round 2 found it stable within 0.5 us at a load of 6 to 9).

export interface ProcessRow {
  pid: number;
  ppid: number;
  /** CPU time used so far, in seconds. */
  seconds: number;
}

/** `ps -o time=` as seconds: `M:SS.ss`, `H:MM:SS` or `D-HH:MM:SS`. */
export function parseCpuTime(text: string): number {
  const trimmed = text.trim();
  const dash = trimmed.indexOf("-");
  const days = dash === -1 ? 0 : Number(trimmed.slice(0, dash));
  const clock = dash === -1 ? trimmed : trimmed.slice(dash + 1);
  const seconds = clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  const value = days * 86_400 + seconds;
  if (!Number.isFinite(value)) throw new Error(`Not a ps time: ${JSON.stringify(text)}`);
  return value;
}

/** The rows of `ps -Ao pid=,ppid=,time=`. */
export function parsePsRows(output: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of output.split("\n")) {
    const [pid, ppid, time] = line.trim().split(/\s+/);
    if (pid === undefined || ppid === undefined || time === undefined) continue;
    rows.push({ pid: Number(pid), ppid: Number(ppid), seconds: parseCpuTime(time) });
  }
  return rows;
}

/** CPU seconds of `root` and every process below it. */
export function treeCpuSeconds(rows: readonly ProcessRow[], root: number): number {
  const tree = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (tree.has(row.ppid) && !tree.has(row.pid)) {
        tree.add(row.pid);
        grew = true;
      }
    }
  }
  let total = 0;
  for (const row of rows) if (tree.has(row.pid)) total += row.seconds;
  return total;
}

export function readTreeCpuSeconds(root: number): number {
  const ps = Bun.spawnSync(["ps", "-Ao", "pid=,ppid=,time="]);
  return treeCpuSeconds(parsePsRows(ps.stdout.toString()), root);
}

/** Microseconds of CPU per request between two readings. */
export function microsPerRequest(before: number, after: number, requests: number): number {
  if (requests <= 0) throw new Error("requests must be positive");
  return ((after - before) / requests) * 1e6;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Interquartile range, by the same midpoint rule as `median` on each half. */
export function iqr(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  const lower = sorted.slice(0, half);
  const upper = sorted.slice(sorted.length % 2 === 1 ? half + 1 : half);
  return median(upper) - median(lower);
}

/**
 * What removing a stage saved: per round, the base run's cost minus the ablated run's,
 * measured next to each other, then the median. Pairing by round cancels drift that a
 * difference of two medians would keep.
 */
export function pairedSaving(base: readonly number[], ablated: readonly number[]): number {
  const rounds = Math.min(base.length, ablated.length);
  const deltas: number[] = [];
  for (let round = 0; round < rounds; round++) {
    deltas.push((base[round] as number) - (ablated[round] as number));
  }
  return median(deltas);
}

/**
 * The order targets run in for one round: rotated by the round, so no target always runs
 * first (on a cold cache) or last (after the others warmed the machine).
 */
export function roundOrder<T>(targets: readonly T[], round: number): T[] {
  if (targets.length === 0) return [];
  const shift = round % targets.length;
  return [...targets.slice(shift), ...targets.slice(0, shift)];
}
