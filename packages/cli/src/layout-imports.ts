// The layout part of a generated boot script (dev) or client entry (build):
// one import per layout file, and each route's `layouts: [...]` chain (PRD-110).

export interface LayoutRegistrations {
  /** One default import per distinct layout file. */
  imports: string[];
  /** Per route, in the order given: `, layouts: [Layout0, Layout1]`, or "" for none. */
  fields: string[];
}

export function layoutRegistrations(
  chains: string[][],
  specifier: (file: string) => string,
): LayoutRegistrations {
  const ids = new Map<string, string>();
  const imports: string[] = [];
  function idFor(file: string): string {
    const existing = ids.get(file);
    if (existing !== undefined) return existing;
    const id = `Layout${ids.size}`;
    ids.set(file, id);
    imports.push(`import ${id} from ${JSON.stringify(specifier(file))};`);
    return id;
  }
  const fields = chains.map((chain) =>
    chain.length === 0 ? "" : `, layouts: [${chain.map(idFor).join(", ")}]`,
  );
  return { imports, fields };
}
