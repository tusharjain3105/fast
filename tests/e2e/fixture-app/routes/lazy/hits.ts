// The request /lazy/other's query makes from the browser; the test watches for it.
export function GET({ query }: { query: Record<string, string> }): { from: string } {
  return { from: query.from ?? "unknown" };
}
