export interface Summary {
  samples: number;
  median: number;
  p95: number;
  /** Interquartile range (p75 - p25), in the metric's unit. */
  spread: number;
  min: number;
  max: number;
}

function sorted(samples: readonly number[]): number[] {
  if (samples.length === 0) throw new Error("stats: no samples");
  return [...samples].sort((a, b) => a - b);
}

function interpolate(ascending: readonly number[], rank: number): number {
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = ascending[lower] ?? 0;
  const high = ascending[upper] ?? low;
  return low + (high - low) * (rank - lower);
}

/** Linear interpolation between closest ranks (the R-7 / numpy default method). */
export function percentile(samples: readonly number[], p: number): number {
  if (p < 0 || p > 100) throw new Error(`stats: percentile must be between 0 and 100, got ${p}`);
  const ascending = sorted(samples);
  return interpolate(ascending, ((ascending.length - 1) * p) / 100);
}

export function median(samples: readonly number[]): number {
  return percentile(samples, 50);
}

// IQR rather than standard deviation: one GC pause or scheduler hiccup should not
// widen the regression threshold for the whole scenario.
export function spread(samples: readonly number[]): number {
  return percentile(samples, 75) - percentile(samples, 25);
}

export function summarize(samples: readonly number[]): Summary {
  const ascending = sorted(samples);
  for (const sample of ascending) {
    if (!Number.isFinite(sample)) throw new Error(`stats: sample is not finite: ${sample}`);
  }
  return {
    samples: ascending.length,
    median: median(ascending),
    p95: percentile(ascending, 95),
    spread: spread(ascending),
    min: ascending[0] ?? 0,
    max: ascending[ascending.length - 1] ?? 0,
  };
}
