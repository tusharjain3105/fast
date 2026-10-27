// The highlights. Each names the matrix row it stands on, so the page can say which of the
// other five also have it rather than calling everything exclusive.
export interface Feature {
  id: string;
  row: string;
  title: string;
  body: string;
  /** A real snippet: code from the docs, or output Fast prints. */
  code?: string;
  /** A real screenshot under public/proof, captured by scripts/capture-proof.ts. */
  shot?: { src: string; alt: string; width: number; height: number };
  doc: string;
}

export const FEATURES: Feature[] = [
  {
    id: "run-once",
    row: "fine-grained",
    title: "Components run once",
    body: "Reading a signal in JSX subscribes that one text node or attribute. A write reaches it and nothing else runs: no virtual DOM, no memo, no dependency arrays.",
    code: `function Counter() {
  const count = state(0);   // runs once, ever
  return <button onClick={() => count.value++}>{count}</button>;
}`,
    doc: "docs/concepts/reactivity-model.mdx",
  },
  {
    id: "config",
    row: "config",
    title: "One typed fast.config.ts",
    body: "Every key completes in the editor with its default in the hover. The same key list runs as a validator when dev, build and start load the file, so a typo stops the command instead of being ignored.",
    code: `✗ fast.config.ts: unknown key "publicdir". Did you mean "publicDir"?`,
    doc: "docs/tooling/config.mdx",
  },
  {
    id: "csp",
    row: "strict-csp",
    title: "A strict CSP you never wrote",
    body: "Fast owns the HTML, so it seals every inline script and style it emits: a fresh nonce per response for SSR, a sha256 hash for static, ISR and PPR. No 'unsafe-inline' for scripts or style elements; style=\"\" attributes are allowed by default (style-src-attr 'unsafe-inline'), and styleAttributes: false tightens that. This page renders per request (it reads the theme cookie) and is served under that policy. In dev, a violation opens the overlay, and the terminal names the config key that would allow it.",
    shot: {
      src: "/proof/csp-overlay.jpg",
      alt: "The fast dev error overlay reporting a Content Security Policy violation: an inline script and an image from another origin, blocked",
      width: 900,
      height: 280,
    },
    doc: "docs/server/security-headers.mdx",
  },
  {
    id: "studio",
    row: "devtools",
    title: "Studio, in the dev server",
    body: "Open /__studio on the same port. Every request with its server waterfall, each page's render mode and why, your routes and rpc() endpoints callable in place, a live graph of every signal, and the database.",
    shot: {
      src: "/proof/studio.jpg",
      alt: "Fast Studio's Requests view, listing requests the dev server answered with their timings",
      width: 1200,
      height: 750,
    },
    doc: "docs/studio/overview.mdx",
  },
  {
    id: "render-modes",
    row: "render-modes",
    title: "A render mode per route",
    body: "renderMode picks ssr, static, isr or ppr with one export in the route file; a client navigation renders in the browser; hydrate = false sends a page with no client script at all.",
    code: `// routes/index.tsx, this page
export const renderMode = "static";`,
    doc: "docs/rendering/isr-ppr-static.mdx",
  },
  {
    id: "search-param",
    row: "typed-search",
    title: "URL state, typed",
    body: "searchParam() is one query-string key as a writable signal, parsed to your type, written back with throttled history calls.",
    code: `const page = searchParam("page", { default: 1, parse: Number });
page.value++;   // ?page=2, typed as number`,
    doc: "docs/routing/search-params.mdx",
  },
  {
    id: "rpc",
    row: "server-functions",
    title: "Server functions with their types",
    body: "Wrap an export of a .server.ts file in rpc() and the browser gets a typed caller. A schema checks every call's arguments on the server. Unwrapped exports stay unreachable.",
    code: `// server/riffs.server.ts
export const listRiffs = rpc(z.tuple([z.number().int().max(100)]), async (limit) =>
  db.select().from(riffs).limit(limit));`,
    doc: "docs/server/server-functions.mdx",
  },
  {
    id: "bun",
    row: "runtime",
    title: "Bun first, on its own server",
    body: "fast dev and fast start serve every app on Fast's own Bun.serve server, and lean on Bun's bundler, SQLite and Redis clients. No speed claim against other servers yet: that comparison is being measured (PRD-68).",
    doc: "docs/README.md",
  },
];
