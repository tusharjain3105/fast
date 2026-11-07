// The route registrations of a generated boot script (dev) or client entry (build).
//
// PRD-69: only the route being served is imported up front, with its layouts. Every other
// route is registered with a `lazy` loader that imports its page and layouts when it is
// visited, so a module-level query() runs on its own page and no other. PRD-110 layout
// chains, PRD-125 title exports and, with a seo block, PRD-127 description and image ride
// along on both kinds.

export interface RegisteredRoute {
  path: string;
  /** The page module. */
  file: string;
  /** Its `_layout.tsx` chain, outermost first. */
  layouts: readonly string[];
  serverNav: boolean;
  loader: boolean;
  flowSteps?: readonly string[];
}

export interface RegistrationOptions {
  /** How the generated code imports a file: a browser path in dev, the file itself in a build. */
  specifier: (file: string) => string;
  /** The URL `<a prefetch>` preloads for a file: the one its import resolves to. */
  preloadUrl: (file: string) => string;
  /** A module's export names, read without running it. */
  exportsOf: (file: string) => readonly string[];
  seo: boolean;
  /** The index of the route the page being served renders, imported up front. */
  eager?: number;
}

export interface RouteRegistrations {
  /** Static imports: the eager route and its layouts. */
  imports: string[];
  /** One `registerRoutes` entry per route, in the order given. */
  entries: string[];
}

const PAGE_EXPORTS = ["title"] as const;
const LAYOUT_EXPORTS = ["title", "titleTemplate"] as const;
const SEO_EXPORTS = ["description", "image"] as const;

export function routeRegistrations(
  routes: readonly RegisteredRoute[],
  options: RegistrationOptions,
): RouteRegistrations {
  const seoExports = options.seo ? SEO_EXPORTS : [];
  // Named only when exported, so the registration stays as small as the module's exports.
  function present(file: string, wanted: readonly string[]): string[] {
    const names = options.exportsOf(file);
    return wanted.filter((name) => names.includes(name));
  }

  // `page` and `layouts` are expressions naming each module's namespace object.
  function fields(route: RegisteredRoute, page: string, layouts: readonly string[]): string {
    const parts = [`page: ${page}.default`];
    for (const name of present(route.file, [...PAGE_EXPORTS, ...seoExports])) {
      parts.push(`${name}: ${page}.${name}`);
    }
    if (layouts.length > 0) {
      parts.push(`layouts: [${layouts.map((layout) => `${layout}.default`).join(", ")}]`);
      const titles = route.layouts.map((file) => present(file, [...LAYOUT_EXPORTS, ...seoExports]));
      if (titles.some((names) => names.length > 0)) {
        const objects = titles.map((names, i) =>
          names.length === 0
            ? "{}"
            : `{ ${names.map((name) => `${name}: ${layouts[i]}.${name}`).join(", ")} }`,
        );
        parts.push(`layoutTitles: [${objects.join(", ")}]`);
      }
    }
    return parts.join(", ");
  }

  function tail(route: RegisteredRoute): string {
    const steps =
      route.flowSteps === undefined ? "" : `, flowSteps: ${JSON.stringify(route.flowSteps)}`;
    return `serverNav: ${route.serverNav}, loader: ${route.loader}${steps}`;
  }

  const imports: string[] = [];
  const layoutIds = new Map<string, string>();
  function eagerLayout(file: string): string {
    const known = layoutIds.get(file);
    if (known !== undefined) return known;
    const id = `Layout${layoutIds.size}`;
    layoutIds.set(file, id);
    imports.push(`import * as ${id} from ${JSON.stringify(options.specifier(file))};`);
    return id;
  }

  const entries = routes.map((route, i) => {
    const path = JSON.stringify(route.path);
    if (Object.is(options.eager, i)) {
      const id = `Route${i}`;
      imports.push(`import * as ${id} from ${JSON.stringify(options.specifier(route.file))};`);
      const layouts = route.layouts.map(eagerLayout);
      return `{ path: ${path}, ${fields(route, id, layouts)}, ${tail(route)} }`;
    }
    const files = [route.file, ...route.layouts];
    const names = files.map((_, k) => `m${k}`);
    const load = files.map((file) => `import(${JSON.stringify(options.specifier(file))})`);
    const lazy =
      `() => Promise.all([${load.join(", ")}]).then(([${names.join(", ")}]) => ` +
      `({ ${fields(route, names[0] as string, names.slice(1))} }))`;
    const preload = files.map((file) => JSON.stringify(options.preloadUrl(file))).join(", ");
    return `{ path: ${path}, lazy: ${lazy}, preload: [${preload}], ${tail(route)} }`;
  });

  return { imports, entries };
}
