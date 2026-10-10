// Medians from two separate processes drift by more than one run's spread (CPU
// clocks, background load): up to 15% between clean runs measured on an M-series
// laptop. A timing change must also exceed 20% to count.
export const TIMING_TOLERANCE = 0.2;

export function elapsedMs(fn: () => void): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
