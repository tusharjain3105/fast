// Which modules an edit affects (PRD-46).
//
// The dev server watches files, not modules. Editing lib/format.ts changes what
// every component importing it renders, and without an importer map the server
// updates the edited file alone and the page keeps the old behaviour.
//
// Edges are recorded as modules are transformed, so the graph is built from
// work the server already does rather than from a separate scan.

// Static and dynamic imports, plus bare side-effect imports. Deliberately a
// regex rather than a parse: this runs on every transform, the shapes are few,
// and a specifier that slips through costs a reload rather than correctness.
const IMPORT_PATTERN =
  /(?:^|[\s;}])import\s+(?:[\w*{}\s,]+\s+from\s+)?["']([^"']+)["']|(?:^|[^.\w])import\s*\(\s*["']([^"']+)["']\s*\)/g;

const LINE_COMMENT = /\/\/[^\n]*/g;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

/** Every module specifier `source` imports, in order, without duplicates. */
export function importSpecifiers(source: string): string[] {
  // Strip comments first so a commented-out import does not create an edge that
  // makes an unrelated file reload forever.
  const stripped = source.replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
  const found: string[] = [];
  const seen = new Set<string>();
  IMPORT_PATTERN.lastIndex = 0;
  let match = IMPORT_PATTERN.exec(stripped);
  while (match !== null) {
    const specifier = match[1] ?? match[2];
    if (specifier !== undefined && !seen.has(specifier)) {
      seen.add(specifier);
      found.push(specifier);
    }
    match = IMPORT_PATTERN.exec(stripped);
  }
  return found;
}

/**
 * The project modules `code` imports, as graph keys.
 *
 * The dev server rewrites relative specifiers to project-absolute paths before
 * serving a module, so by the time this runs the edges are plain paths. The
 * query is stripped because a versioned re-import of the same file is the same
 * module: keeping "?v=1" would file it as a separate node and the component
 * would stop being reachable from the file that changed.
 */
export function projectImports(code: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const specifier of importSpecifiers(code)) {
    if (!specifier.startsWith("/")) continue;
    if (specifier.startsWith("/@fast/") || specifier.startsWith("/@npm/")) continue;
    const module = specifier.slice(1).split("?")[0] as string;
    if (module.length === 0 || seen.has(module)) continue;
    seen.add(module);
    found.push(module);
  }
  return found;
}

/** A module that can only ever be answered with a reload. */
function isReloadOnly(module: string): boolean {
  return (
    /\.server\.[jt]sx?$/.test(module) ||
    /(^|\/)route\.[jt]sx?$/.test(module) ||
    /(^|\/)ws\.[jt]sx?$/.test(module) ||
    // No layout instance is recorded, so a swap reaching one would rebuild the
    // page under a layout still bound to the old copy of a shared module.
    /(^|\/)_layout\.[jt]sx?$/.test(module)
  );
}

export class ImportGraph {
  // module -> the modules that import it.
  readonly #importers = new Map<string, Set<string>>();
  // module -> what it imported last time it was recorded, so an edge removed
  // from a file is removed from the graph too.
  readonly #imports = new Map<string, Set<string>>();

  /** Records `module`'s imports, replacing whatever it declared before. */
  record(module: string, imports: readonly string[]): void {
    const previous = this.#imports.get(module);
    if (previous !== undefined) {
      for (const old of previous) this.#importers.get(old)?.delete(module);
    }
    const next = new Set(imports);
    this.#imports.set(module, next);
    for (const target of next) {
      let set = this.#importers.get(target);
      if (set === undefined) {
        set = new Set();
        this.#importers.set(target, set);
      }
      set.add(module);
    }
  }

  /**
   * `module` and every module that imports it, transitively.
   *
   * The visited set is what makes a cyclic import terminate rather than
   * recursing until the stack gives out.
   */
  affectedBy(module: string): string[] {
    const visited = new Set<string>([module]);
    const queue = [module];
    while (queue.length > 0) {
      const current = queue.pop() as string;
      for (const importer of this.#importers.get(current) ?? []) {
        if (visited.has(importer)) continue;
        visited.add(importer);
        queue.push(importer);
      }
    }
    return Array.from(visited);
  }

  /** True when the browser has requested `module` or a module that imports it. */
  has(module: string): boolean {
    return this.#imports.has(module) || this.#importers.has(module);
  }

  /**
   * True when a change to `module` must reload rather than swap.
   *
   * A `.server` module never reaches the browser, so nothing is mounted to
   * replace; its importers still need the server's new behaviour, and only a
   * reload delivers that. Route and websocket handlers are the same case.
   */
  reloadOnly(module: string): boolean {
    return isReloadOnly(module);
  }
}
