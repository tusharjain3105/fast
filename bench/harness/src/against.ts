import type { ScenarioResult } from "./schema";

export type AgainstStatus = "ok" | "within spread" | "loss" | "missing" | "failed";

export interface AgainstRow {
  scenario: string;
  fast: number | null;
  rival: number | null;
  /** Fast's median over the rival's; null when one side did not run the scenario. */
  ratio: number | null;
  /** How far the ratio can move within the two runs' spreads. */
  spread: number;
  status: AgainstStatus;
}

const FAST = "fast";

/**
 * PRD-153's internal row: the Fast bench apps with Fast's security defaults turned off in
 * their config, nothing else changed. Printed for Fast's own work, never in a verdict, and
 * never saved, so it cannot reach published results.
 */
export const LIKE_FOR_LIKE = "fast-defaults-off";

/** Frameworks whose results are never saved. */
export const INTERNAL_FRAMEWORKS: readonly string[] = [LIKE_FOR_LIKE];

/** A rival's equal-security variant: the same app with Fast's default security added. */
export function secureVariant(rival: string): string {
  return `${rival}-secure`;
}

/**
 * Fast against one rival per scenario, on a higher-is-better metric (rps). The ratio's
 * spread combines the two relative spreads (IQR over median) in quadrature, as independent errors.
 */
export function compareAgainst(
  results: ScenarioResult[],
  rival: string,
  metric = "rps",
  fastName = FAST,
): AgainstRow[] {
  const order: string[] = [];
  const medians = new Map<string, { fast?: [number, number]; rival?: [number, number] }>();
  for (const result of results) {
    const side =
      result.framework.name === fastName
        ? "fast"
        : result.framework.name === rival
          ? "rival"
          : null;
    const value = result.metrics[metric];
    if (side === null || value === undefined) continue;
    let entry = medians.get(result.scenario);
    if (entry === undefined) {
      entry = {};
      medians.set(result.scenario, entry);
      order.push(result.scenario);
    }
    entry[side] = [value.median, value.spread];
  }
  return order.map((scenario): AgainstRow => {
    const entry = medians.get(scenario) ?? {};
    const fast = entry.fast;
    const other = entry.rival;
    if (fast === undefined || other === undefined || other[0] === 0 || fast[0] === 0) {
      return {
        scenario,
        fast: fast?.[0] ?? null,
        rival: other?.[0] ?? null,
        ratio: null,
        spread: 0,
        status: fast === undefined || other === undefined ? "missing" : "failed",
      };
    }
    const ratio = fast[0] / other[0];
    const spread = ratio * Math.hypot(fast[1] / fast[0], other[1] / other[0]);
    const status: AgainstStatus =
      ratio >= 1 ? "ok" : ratio + spread >= 1 ? "within spread" : "loss";
    return { scenario, fast: fast[0], rival: other[0], ratio, spread, status };
  });
}

/** A loss beyond the spread, a scenario one side lacks or served at 0 rps, or nothing compared. */
export function againstFailed(rows: AgainstRow[]): boolean {
  return (
    rows.length === 0 || rows.some((row) => row.status !== "ok" && row.status !== "within spread")
  );
}

function thousands(value: number | null): string {
  if (value === null) return "-";
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : value.toFixed(0);
}

const VERDICT: Record<AgainstStatus, string> = {
  ok: "ok",
  "within spread": "within spread",
  loss: "LOSS",
  missing: "MISSING",
  failed: "FAILED",
};

function verdict(row: AgainstRow, rival: string): string {
  if (row.status !== "failed") return VERDICT[row.status];
  const zero = [row.fast === 0 ? "fast" : null, row.rival === 0 ? rival : null].filter(
    (side) => side !== null,
  );
  return `FAILED (${zero.join(" and ")} 0 rps)`;
}

export function formatAgainst(rows: AgainstRow[], rival: string, title?: string): string[] {
  const width = Math.max(0, ...rows.map((row) => row.scenario.length));
  const heading = `fast against ${rival} (rps, median of each run; ratio fast/${rival}):`;
  const lines = [title === undefined ? heading : `${title}: ${heading}`];
  lines.push(...rowLines(rows, rival, width));
  const losses = rows.filter((row) => row.status === "loss").length;
  const missing = rows.filter((row) => row.status === "missing").length;
  const failed = rows.filter((row) => row.status === "failed").length;
  lines.push(
    `  ${losses} loss(es) beyond the spread, ${missing} missing, ${failed} failed: ${againstFailed(rows) ? "FAIL" : "pass"}`,
  );
  return lines;
}

function rowLines(rows: AgainstRow[], rival: string, width: number): string[] {
  return rows.map((row) => {
    const ratio = row.ratio === null ? "-" : `${row.ratio.toFixed(2)} ±${row.spread.toFixed(2)}`;
    return `  ${row.scenario.padEnd(width)}  fast ${thousands(row.fast).padStart(6)}  ${rival} ${thousands(row.rival).padStart(6)}  ${ratio.padEnd(11)}  ${verdict(row, rival)}`;
  });
}

/** Rows printed for reference, outside the verdict, under their own label. */
export function formatReference(rows: AgainstRow[], rival: string, label: string): string[] {
  const width = Math.max(0, ...rows.map((row) => row.scenario.length));
  return [`${label}, not in the verdict: fast against ${rival}:`, ...rowLines(rows, rival, width)];
}

/** The internal defaults-off rows, labelled as such and outside the verdict. */
export function formatLikeForLike(rows: AgainstRow[], rival: string): string[] {
  const width = Math.max(0, ...rows.map((row) => row.scenario.length));
  return [
    `internal, not in the verdict and never saved: ${LIKE_FOR_LIKE} (the same apps, security headers, CSP, CSRF and body limit off in fast.config.ts) against ${rival}:`,
    ...rowLines(rows, rival, width),
  ];
}
