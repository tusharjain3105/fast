import { describe, expect, it } from "bun:test";

import { type RegisteredRoute, routeRegistrations } from "../src/route-registrations";

// PRD-69: the boot script registers every file route, but imports only the modules of the
// route being served (dev) or none at all (the built client entry). Every other route
// loads its page and layouts when it is visited. PRD-110 layout chains, PRD-125 title and
// PRD-127 seo exports ride along as they did when every route was imported up front.

const EXPORTS: Record<string, readonly string[]> = {
  "/r/index.tsx": ["default", "title"],
  "/r/about.tsx": ["default", "title", "description", "image"],
  "/r/a/index.tsx": ["default"],
  "/r/_layout.tsx": ["default", "titleTemplate"],
  "/r/a/_layout.tsx": ["default", "title", "description"],
};

const ROUTES: RegisteredRoute[] = [
  { path: "/", file: "/r/index.tsx", layouts: ["/r/_layout.tsx"], serverNav: false, loader: false },
  {
    path: "/about",
    file: "/r/about.tsx",
    layouts: ["/r/_layout.tsx"],
    serverNav: true,
    loader: true,
  },
  {
    path: "/a",
    file: "/r/a/index.tsx",
    layouts: ["/r/_layout.tsx", "/r/a/_layout.tsx"],
    serverNav: false,
    loader: false,
    flowSteps: ["one", "two"],
  },
];

const OPTIONS = {
  specifier: (file: string): string => `/routes${file.slice(2)}`,
  preloadUrl: (file: string): string => `/pre${file.slice(2)}`,
  exportsOf: (file: string): readonly string[] => EXPORTS[file] ?? [],
  seo: false,
};

// ---------------------------------------------------------------------------
// Task 1: only the current route and its layouts are imported up front
// ---------------------------------------------------------------------------
describe("routeRegistrations(): the route being served", () => {
  it("imports the current route and its layouts, and nothing else", () => {
    const { imports } = routeRegistrations(ROUTES, { ...OPTIONS, eager: 2 });
    expect(imports).toEqual([
      'import * as Route2 from "/routes/a/index.tsx";',
      'import * as Layout0 from "/routes/_layout.tsx";',
      'import * as Layout1 from "/routes/a/_layout.tsx";',
    ]);
  });

  it("registers the current route with its page, layouts and title exports", () => {
    const { entries } = routeRegistrations(ROUTES, { ...OPTIONS, eager: 2 });
    expect(entries[2]).toBe(
      '{ path: "/a", page: Route2.default, layouts: [Layout0.default, Layout1.default], ' +
        "layoutTitles: [{ titleTemplate: Layout0.titleTemplate }, { title: Layout1.title }], " +
        'serverNav: false, loader: false, flowSteps: ["one","two"] }',
    );
  });

  it("with no current route (the built client entry), imports nothing", () => {
    expect(routeRegistrations(ROUTES, OPTIONS).imports).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: every other route loads its modules when visited
// ---------------------------------------------------------------------------
describe("routeRegistrations(): every other route", () => {
  it("registers a lazy loader importing the page and its layouts, and their preload URLs", () => {
    const { entries } = routeRegistrations(ROUTES, { ...OPTIONS, eager: 2 });
    expect(entries[0]).toBe(
      '{ path: "/", lazy: () => Promise.all([import("/routes/index.tsx"), ' +
        'import("/routes/_layout.tsx")]).then(([m0, m1]) => ({ page: m0.default, ' +
        "title: m0.title, layouts: [m1.default], layoutTitles: [{ titleTemplate: m1.titleTemplate }] })), " +
        'preload: ["/pre/index.tsx", "/pre/_layout.tsx"], serverNav: false, loader: false }',
    );
  });

  it("keeps serverNav and loader on a lazy route, so the router knows them before it loads", () => {
    const { entries } = routeRegistrations(ROUTES, OPTIONS);
    expect(entries[1]).toContain("serverNav: true, loader: true }");
    expect(entries[1]).toContain('lazy: () => Promise.all([import("/routes/about.tsx")');
  });

  it("a route with no layouts has none", () => {
    const { entries } = routeRegistrations(
      [{ path: "/x", file: "/r/x.tsx", layouts: [], serverNav: false, loader: false }],
      OPTIONS,
    );
    expect(entries[0]).toBe(
      '{ path: "/x", lazy: () => Promise.all([import("/routes/x.tsx")]).then(([m0]) => ' +
        '({ page: m0.default })), preload: ["/pre/x.tsx"], serverNav: false, loader: false }',
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-127: description and image ride along only with a seo block
// ---------------------------------------------------------------------------
describe("routeRegistrations(): seo exports", () => {
  it("without seo: neither the page's nor a layout's description and image", () => {
    const { entries } = routeRegistrations(ROUTES, { ...OPTIONS, eager: 1 });
    expect(entries[1]).toBe(
      '{ path: "/about", page: Route1.default, title: Route1.title, layouts: [Layout0.default], ' +
        "layoutTitles: [{ titleTemplate: Layout0.titleTemplate }], serverNav: true, loader: true }",
    );
  });

  it("with seo: the description and image each module exports", () => {
    const { entries } = routeRegistrations(ROUTES, { ...OPTIONS, seo: true, eager: 1 });
    expect(entries[1]).toContain(
      "page: Route1.default, title: Route1.title, description: Route1.description, image: Route1.image",
    );
    const lazy = routeRegistrations(ROUTES, { ...OPTIONS, seo: true }).entries[2];
    expect(lazy).toContain(
      "layoutTitles: [{ titleTemplate: m1.titleTemplate }, { title: m2.title, description: m2.description }]",
    );
  });
});
