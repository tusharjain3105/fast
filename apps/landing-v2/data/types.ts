// "n/a": the row is outside what that project is (a UI row for a server framework, a server
// row for a build tool). "unverified": not confirmed from the project's own docs, so not claimed.
export type CellValue =
  | "yes"
  | "partial"
  | "no"
  | "n/a"
  | "via plugin"
  | "soon"
  | "text"
  | "unverified";

export interface Cell {
  value: CellValue;
  /** Short, plain qualifier shown under the value. */
  note: string;
  /**
   * Proof. Fast cells: a repo path ("docs/...", "prds/..."). Competitor cells: the official
   * doc page the cell was checked against.
   */
  href: string;
}

export type CompetitorId = "nextjs" | "elysia" | "tanstackStart" | "vite" | "solidStart";

export interface Competitor {
  id: CompetitorId;
  name: string;
  /** What it is, stated plainly so a "n/a" reads as a category, not a gap. */
  kind: string;
  home: string;
}

export interface Row {
  id: string;
  label: string;
  fast: Cell;
  others: Record<CompetitorId, Cell>;
}

export interface Group {
  title: string;
  rows: Row[];
}
