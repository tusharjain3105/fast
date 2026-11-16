// Test only: puts a test key set where advisoryKeySet() looks, from FAST_TEST_ADVISORY_KEYS.
// Loaded with `bun --preload` by the autopatch tests; production code never reads that variable.
const raw = process.env.FAST_TEST_ADVISORY_KEYS;
if (raw !== undefined) {
  (globalThis as Record<symbol, unknown>)[Symbol.for("fast.advisories.testKeySet")] =
    JSON.parse(raw);
}
