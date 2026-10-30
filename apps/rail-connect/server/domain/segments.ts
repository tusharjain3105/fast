// A berth's occupancy over a run's segments (stop i to stop i + 1), one bit per segment.
// A booking from stop `from` to stop `to` occupies segments from..to-1.

export function emptyMask(segments: number): Uint8Array {
  return new Uint8Array(Math.ceil(segments / 8));
}

export function isFree(mask: Uint8Array, from: number, to: number): boolean {
  for (let segment = from; segment < to; segment++) {
    if (((mask[segment >> 3] ?? 0) & (1 << (segment & 7))) !== 0) return false;
  }
  return true;
}

export function occupy(mask: Uint8Array, from: number, to: number): Uint8Array {
  const next = new Uint8Array(mask);
  for (let segment = from; segment < to; segment++)
    next[segment >> 3] = (next[segment >> 3] ?? 0) | (1 << (segment & 7));
  return next;
}

export function release(mask: Uint8Array, from: number, to: number): Uint8Array {
  const next = new Uint8Array(mask);
  for (let segment = from; segment < to; segment++)
    next[segment >> 3] = (next[segment >> 3] ?? 0) & ~(1 << (segment & 7));
  return next;
}
