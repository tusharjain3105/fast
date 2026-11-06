import type { ScenarioResult } from "./schema";

export type AgainstStatus = "ok" | "within spread" | "loss" | "missing";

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
 * Fast against one rival per scenario, on a higher-is-better metric (rps). The ratio's
 * spread adds the two relative spreads (IQR over median), the first-order error of a quotient.
 */
export function compareAgainst(
  results: ScenarioResult[],
  rival: string,
  metric = "rps",
): AgainstRow[] {
  const order: string[] = [];
  const medians = new Map<string, { fast?: [number, number]; rival?: [number, number] }>();
  for (const result of results) {
    const side =
      result.framework.name === FAST ? "fast" : result.framework.name === rival ? "rival" : null;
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
        status: "missing",
      };
    }
    const ratio = fast[0] / other[0];
    const spread = ratio * (fast[1] / fast[0] + other[1] / other[0]);
    const status: AgainstStatus =
      ratio >= 1 ? "ok" : ratio + spread >= 1 ? "within spread" : "loss";
    return { scenario, fast: fast[0], rival: other[0], ratio, spread, status };
  });
}

/** A loss beyond the spread, a scenario one side lacks, or nothing compared at all. */
export function againstFailed(rows: AgainstRow[]): boolean {
  return rows.length === 0 || rows.some((row) => row.status === "loss" || row.status === "missing");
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
};

export function formatAgainst(rows: AgainstRow[], rival: string): string[] {
  const width = Math.max(0, ...rows.map((row) => row.scenario.length));
  const lines = [`fast against ${rival} (rps, median of each run; ratio fast/${rival}):`];
  for (const row of rows) {
    const ratio = row.ratio === null ? "-" : `${row.ratio.toFixed(2)} ±${row.spread.toFixed(2)}`;
    lines.push(
      `  ${row.scenario.padEnd(width)}  fast ${thousands(row.fast).padStart(6)}  ${rival} ${thousands(row.rival).padStart(6)}  ${ratio.padEnd(11)}  ${VERDICT[row.status]}`,
    );
  }
  const losses = rows.filter((row) => row.status === "loss").length;
  const missing = rows.filter((row) => row.status === "missing").length;
  lines.push(
    `  ${losses} loss(es) beyond the spread, ${missing} missing: ${againstFailed(rows) ? "FAIL" : "pass"}`,
  );
  return lines;
}
