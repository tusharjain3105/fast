// Only numbers Fast measures, each with how. Source run: `bun run bench self` (bench/README.md),
// saved as bench/results/self-2026-10-24T17-51-28-322Z.json (gitignored, so the figures are
// copied here). Machine: Apple M1 Pro, 10 cores, 32 GB, macOS 27, Bun 1.4.4, commit ec1b96f.
// Not shown: a list reorder (row swap). PRD-94 is open, and the number is not one to lead with.

export const BENCH_RUN = {
  date: "2026-10-24",
  command: "bun run bench self",
  machine: "Apple M1 Pro, 10 cores, 32 GB, macOS, Bun 1.4.4",
  commit: "ec1b96f",
  readme: "bench/README.md",
};

export interface MeasuredNumber {
  id: string;
  display: string;
  label: string;
  method: string;
}

export const NUMBERS: MeasuredNumber[] = [
  {
    id: "update",
    display: "1.86 µs",
    label: "to write one changed value among 1,000 bound text nodes",
    method:
      "Scenario update/bindings=1000, updateOne: one signal write, median of 20 runs (p95 2.31 µs). Runs on happy-dom, not a browser, so it includes happy-dom's own cost.",
  },
  {
    id: "ssr",
    display: "83 µs",
    label: "to server-render a 100-row page",
    method:
      "Scenario ssr/rows=100: renderToString of the hydration page, median of 30 runs (p95 88 µs).",
  },
  {
    id: "cold-start",
    display: "17 ms",
    label: "from a new Bun process to the first SSR response",
    method:
      "Scenario cold-start, firstResponse: spawn Bun, import Fast, serve, time the first rendered response. Median of 20 (listening at 15.4 ms).",
  },
  {
    id: "bundle",
    display: "20.6 KB",
    label: "of JavaScript, gzipped, for a one-route counter app",
    method:
      "Scenario bundle/counter-app: every JS file fast build writes for the browser, 21,121 bytes gzip, 58,852 bytes minified.",
  },
];

// This page's own client JavaScript under fast start, measured by e2e/landing.spec.ts on every
// run: the test fails when the page drifts more than 5% from these, so they are re-measured,
// not guessed. Measured 2026-11-01 (PRD-140 adds the persist hook every page carries).
export const PAGE_JS = {
  rawBytes: 114723,
  gzipBytes: 38402,
};
