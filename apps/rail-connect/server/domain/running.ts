import { addDays, parseDay, todayInIndia } from "./dates";

// Simulated running status. Indian Railways publishes no running-status API (spec 9), so a
// run's delays come from a random walk seeded by its train and date: the same run tells the
// same story in every process and at every reload. Pure: safe in a <Dynamic> hole that runs
// again while hydrating.

export interface SimStop {
  seq: number;
  station: string;
  arrMin: number | null;
  depMin: number | null;
  /** Day of arrival, 1 for the day the run leaves its origin. */
  dayOffset: number;
  /** Day of departure: one more than dayOffset when the halt spans midnight. */
  depDayOffset: number;
  distanceKm: number;
}

export interface RunningStatus {
  phase: "not-started" | "running" | "arrived";
  /** Minutes late at the latest point passed (0 before departure). */
  delayMin: number;
  lastSeq: number | null;
  nextSeq: number | null;
  /** Between the last and the next halt: 0 at the last, 1 at the next. */
  progress: number;
  /** Standing at the last halt rather than moving towards the next. */
  atStation: boolean;
  stops: readonly {
    seq: number;
    expectedArr: number | null;
    expectedDep: number | null;
    passed: boolean;
  }[];
  asOf: number;
}

const MINUTE = 60_000;
const PREMIUM = new Set(["Raj", "Shtb", "JShtb", "Drnt"]);
const EARLIEST_MIN = -5;

function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

/** mulberry32: a small, fast, seedable generator in [0, 1). */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function scheduled(date: string, day: number, minutes: number): number {
  return Date.parse(`${date}T00:00:00+05:30`) + ((day - 1) * 1440 + minutes) * MINUTE;
}

/** Each halt's arrival and departure delay (minutes) for one run. */
function delays(
  train: string,
  type: string,
  date: string,
  count: number,
): { arr: number[]; dep: number[] } {
  const random = generator(hash(`${train}|${date}`));
  const premium = PREMIUM.has(type);
  const drift = premium ? 1 : 3;
  const arr: number[] = [0];
  const dep: number[] = [Math.round(random() * (premium ? 5 : 15))];
  for (let index = 1; index < count; index++) {
    // Mostly a few minutes either way per segment, sometimes an incident (signal, crossing).
    const noise = (random() + random() + random() - 1.5) * 6;
    const incident = random() < (premium ? 0.02 : 0.06) ? 20 + random() * 70 : 0;
    const late = Math.max(
      EARLIEST_MIN,
      Math.round((dep[index - 1] ?? 0) + drift + noise + incident),
    );
    arr.push(late);
    // A halt can absorb a little of the delay; a train never leaves before its time.
    dep.push(Math.max(0, late - Math.round(random() * 3)));
  }
  return { arr, dep };
}

export function simulate(input: {
  train: string;
  type: string;
  date: string;
  stops: readonly SimStop[];
  now: number;
}): RunningStatus {
  if (parseDay(input.date) === null || !Number.isFinite(input.now)) {
    const stops = input.stops.map((stop) => ({
      seq: stop.seq,
      expectedArr: null,
      expectedDep: null,
      passed: false,
    }));
    return {
      phase: "not-started",
      delayMin: 0,
      lastSeq: null,
      nextSeq: null,
      progress: 0,
      atStation: false,
      stops,
      asOf: 0,
    };
  }
  const { stops, date, now } = input;
  const late = delays(input.train, input.type, date, stops.length);
  const expected = stops.map((stop, index) => ({
    seq: stop.seq,
    expectedArr:
      stop.arrMin === null
        ? null
        : scheduled(date, stop.dayOffset, stop.arrMin) + (late.arr[index] ?? 0) * MINUTE,
    expectedDep:
      stop.depMin === null
        ? null
        : scheduled(date, stop.depDayOffset, stop.depMin) + (late.dep[index] ?? 0) * MINUTE,
  }));
  const passedAt = (index: number): number => {
    const stop = expected[index];
    return stop?.expectedDep ?? stop?.expectedArr ?? Number.POSITIVE_INFINITY;
  };
  const withPassed = expected.map((stop, index) => ({ ...stop, passed: passedAt(index) <= now }));
  const base = { stops: withPassed, asOf: now };
  const first = expected[0];
  const last = expected.at(-1);

  if (first === undefined || first.expectedDep === null || now < first.expectedDep) {
    return {
      ...base,
      phase: "not-started",
      delayMin: 0,
      lastSeq: null,
      nextSeq: null,
      progress: 0,
      atStation: false,
    };
  }
  if (last !== undefined && last.expectedArr !== null && now >= last.expectedArr) {
    return {
      ...base,
      phase: "arrived",
      delayMin: late.arr.at(-1) ?? 0,
      lastSeq: last.seq,
      nextSeq: null,
      progress: 0,
      atStation: true,
    };
  }
  for (let index = 1; index < expected.length; index++) {
    const previous = expected[index - 1];
    const stop = expected[index];
    if (previous === undefined || stop === undefined || stop.expectedArr === null) continue;
    const leftAt = previous.expectedDep ?? stop.expectedArr;
    if (now < stop.expectedArr) {
      const span = Math.max(1, stop.expectedArr - leftAt);
      return {
        ...base,
        phase: "running",
        delayMin: late.dep[index - 1] ?? 0,
        lastSeq: previous.seq,
        nextSeq: stop.seq,
        progress: Math.min(1, Math.max(0, (now - leftAt) / span)),
        atStation: false,
      };
    }
    if (stop.expectedDep !== null && now < stop.expectedDep) {
      return {
        ...base,
        phase: "running",
        delayMin: late.arr[index] ?? 0,
        lastSeq: stop.seq,
        nextSeq: expected[index + 1]?.seq ?? null,
        progress: 0,
        atStation: true,
      };
    }
  }
  return {
    ...base,
    phase: "arrived",
    delayMin: late.arr.at(-1) ?? 0,
    lastSeq: last?.seq ?? null,
    nextSeq: null,
    progress: 0,
    atStation: true,
  };
}

/**
 * The run someone asking "where is this train" means when they give no date: one that left on
 * an earlier day and is still on the way (an overnight train after midnight), else today's.
 */
export function defaultRunDate(input: {
  train: string;
  type: string;
  stops: readonly SimStop[];
  now: number;
}): string {
  const today = todayInIndia(new Date(input.now));
  const lastDay = Math.max(1, ...input.stops.map((stop) => stop.dayOffset));
  for (let back = 1; back < lastDay + 1; back++) {
    const date = addDays(today, -back);
    if (simulate({ ...input, date }).phase === "running") return date;
  }
  return today;
}
