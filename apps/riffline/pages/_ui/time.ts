const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Compact relative time: "now", "4m", "3h", "2d", then a date.
 *
 * Rendered on the server and again on the client, so it takes `now` as an
 * argument: reading the clock inside would make the two disagree and the
 * hydration diff would flag every timestamp on the page.
 */
export function relativeTime(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const delta = now - then;
  // Clock skew can make a riff look posted in the future; "now" beats "-3m".
  if (delta < MINUTE) return "now";
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}m`;
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h`;
  if (delta < 7 * DAY) return `${Math.floor(delta / DAY)}d`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
