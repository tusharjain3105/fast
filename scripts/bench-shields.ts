import { createShieldStage } from "../packages/cli/src/shield-stage";
// PRD-159 FR4: the shield stage's cost per request, with 0 and with 20 shields.
//   bun scripts/bench-shields.ts
// Measures the stage itself on requests that match no shield (the common case), in process, so
// the number is not lost in HTTP's own cost. Zero shields leave the server's options as they
// are: no wrapper to measure.
import type { ShieldRule } from "../packages/core/src/advisories/feed";

function rules(count: number): ShieldRule[] {
  const kinds: ShieldRule[] = [
    { action: "reject", match: { path: "/api/**/admin", method: ["POST"] } },
    { action: "reject", match: { header: { name: "x-middleware-subrequest", present: true } } },
    {
      action: "stripHeader",
      header: "x-forwarded-host",
      match: { header: { name: "x-forwarded-host", prefix: "evil" } },
    },
    { action: "reject", match: { path: "/_next/*/action", contentType: "text/x-component" } },
    { action: "reject", match: { query: "__proto__" } },
  ];
  return Array.from({ length: count }, (_, i) => kinds[i % kinds.length] as ShieldRule);
}

function measure(label: string, run: () => void): number {
  for (let i = 0; i < 50_000; i++) run();
  const rounds = 5;
  const perRound = 200_000;
  const results: number[] = [];
  for (let r = 0; r < rounds; r++) {
    const started = Bun.nanoseconds();
    for (let i = 0; i < perRound; i++) run();
    results.push((Bun.nanoseconds() - started) / perRound);
  }
  results.sort((a, b) => a - b);
  const median = results[Math.floor(rounds / 2)] ?? 0;
  console.log(`${label}: median ${median.toFixed(1)} ns per request`);
  return median;
}

const request = new Request("http://localhost:3000/blog/hello-world?page=2", {
  headers: { accept: "text/html", "user-agent": "bench" },
});
const next = (): Response | null => null;

const empty = createShieldStage(() => {});
const emptyOptions = { fetch: next, routes: {} };
console.log(`0 shields: options unchanged = ${empty.wrap(emptyOptions) === emptyOptions}`);
measure("0 shields, the app's own fetch (baseline)", () => void next());

const now = Date.now();
const feed = {
  schema: 1 as const,
  sequence: 2,
  issuedAt: new Date(now - 1000).toISOString(),
  expiresAt: new Date(now + 86_400_000).toISOString(),
  revokedKeys: [],
  advisories: [
    {
      id: "FAST-B",
      severity: "critical" as const,
      package: "@fast/core",
      affected: "<9.0.0",
      fixed: "9.0.0",
      shields: rules(20),
    },
  ],
};
const twenty = createShieldStage(() => {});
twenty.update(feed, { installed: { "@fast/core": "1.0.0" }, severities: new Set(["critical"]) });
const guarded = twenty.wrap({ fetch: next }).fetch as (req: Request, server: never) => unknown;
console.log(`20 shields active: ${twenty.size}`);
measure("20 shields, the whole stage on a request no shield matches", () => {
  void guarded(request, undefined as never);
});
const withQuery = new Request("http://localhost:3000/blog/hello-world?page=2&x=%41", {
  headers: { accept: "text/html" },
});
const escaped = new Request("http://localhost:3000/blog/%68ello?page=2&x=%41", withQuery);
measure("20 shields, a request with an escaped path and an escaped query", () => {
  void guarded(escaped, undefined as never);
});
