// The layout part of a generated boot script (dev) or client entry (build):
// one import per layout file, and each route's `layouts: [...]` chain (PRD-110),
// with the layouts' title exports for client navigation (PRD-125), and with a seo block their
// description and image (PRD-127).

export interface LayoutRegistrations {
  /** One import per distinct layout file, plus a `LayoutNTitles` object for one with title exports. */
  imports: string[];
  /** Per route, in the order given: `, layouts: [Layout0, Layout1]`, or "" for none. */
  fields: string[];
}

const TITLE_EXPORTS = [
  ["title", "Title"],
  ["titleTemplate", "TitleTemplate"],
] as const;

const SEO_EXPORTS = [
  ["description", "Description"],
  ["image", "Image"],
] as const;

export function layoutRegistrations(
  chains: string[][],
  specifier: (file: string) => string,
  exportsOf: (file: string) => readonly string[] = () => [],
  options: { seo?: boolean } = {},
): LayoutRegistrations {
  const wanted = options.seo === true ? [...TITLE_EXPORTS, ...SEO_EXPORTS] : TITLE_EXPORTS;
  const ids = new Map<string, { id: string; titles: boolean }>();
  const imports: string[] = [];
  function entryFor(file: string): { id: string; titles: boolean } {
    const existing = ids.get(file);
    if (existing !== undefined) return existing;
    const id = `Layout${ids.size}`;
    const names = exportsOf(file);
    // Named only when exported: a bundler warns on, and a browser refuses, a missing name.
    const present = wanted.filter(([name]) => names.includes(name));
    const entry = { id, titles: present.length > 0 };
    ids.set(file, entry);
    const source = JSON.stringify(specifier(file));
    if (!entry.titles) {
      imports.push(`import ${id} from ${source};`);
      return entry;
    }
    const named = present.map(([name, suffix]) => `${name} as ${id}${suffix}`).join(", ");
    const fields = present.map(([name, suffix]) => `${name}: ${id}${suffix}`).join(", ");
    imports.push(`import ${id}, { ${named} } from ${source};`);
    imports.push(`const ${id}Titles = { ${fields} };`);
    return entry;
  }
  const fields = chains.map((chain) => {
    if (chain.length === 0) return "";
    const entries = chain.map(entryFor);
    const layouts = `, layouts: [${entries.map((entry) => entry.id).join(", ")}]`;
    if (!entries.some((entry) => entry.titles)) return layouts;
    const titles = entries.map((entry) => (entry.titles ? `${entry.id}Titles` : "{}"));
    return `${layouts}, layoutTitles: [${titles.join(", ")}]`;
  });
  return { imports, fields };
}
