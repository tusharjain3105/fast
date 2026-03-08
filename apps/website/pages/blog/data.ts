// ---------------------------------------------------------------------------
// Blog mock data — framework update posts
// ---------------------------------------------------------------------------

interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  date: string;
  category: "release" | "deep-dive" | "announcement" | "tutorial";
  readTime: string;
  content: string[];
}

const CATEGORY_COLORS: Record<BlogPost["category"], string> = {
  release: "#38bdf8",
  "deep-dive": "#a78bfa",
  announcement: "#34d399",
  tutorial: "#fbbf24",
};

const CATEGORY_LABELS: Record<BlogPost["category"], string> = {
  release: "Release",
  "deep-dive": "Deep Dive",
  announcement: "Announcement",
  tutorial: "Tutorial",
};

const POSTS: BlogPost[] = [
  {
    slug: "fast-v0.2-control-flow",
    title: "Fast v0.2 — Control Flow Components",
    excerpt:
      "Introducing <Show>, <For>, and <Switch> — primitives for conditional and list rendering with fine-grained updates.",
    date: "2026-03-05",
    category: "release",
    readTime: "3 min read",
    content: [
      "We're excited to ship Fast v0.2 with three new control flow components that make conditional and list rendering declarative while keeping updates surgically precise.",
      "The <Show> component renders its children only when a condition is truthy. Unlike a ternary in React, <Show> doesn't re-run the parent component — it subscribes directly to the signal and swaps DOM nodes in place. It also supports a fallback prop for the falsy case.",
      "The <For> component iterates over a reactive array. When an item is added or removed, only that specific DOM node is created or destroyed. Existing items are never re-rendered. This is possible because <For> tracks each item by reference, not by index.",
      "Finally, <Switch> and <Match> give you multi-branch conditionals. Think of it as a reactive switch statement — only the matching branch is mounted, and switching between branches is a single DOM swap.",
      "All three components work seamlessly with SSR. On the server they render the initial state to HTML. On the client, hydration picks up the reactive subscriptions without any flash of content.",
      "Upgrade with: bun add @fast/core@0.2.0",
    ],
  },
  {
    slug: "fine-grained-reactivity-explained",
    title: "Fine-Grained Reactivity Explained",
    excerpt:
      "How Fast tracks dependencies at the signal level to deliver surgical DOM updates — no virtual DOM, no diffing.",
    date: "2026-02-28",
    category: "deep-dive",
    readTime: "6 min read",
    content: [
      "Most frameworks re-render entire component trees when state changes. Fast takes a fundamentally different approach: it tracks exactly which DOM nodes depend on which signals, and updates only those nodes.",
      "At the core is the state() primitive. When you call state(0), you get a reactive container with a .value property. Reading .value inside a tracked context (like a JSX expression) registers a dependency. Writing to .value notifies only the registered subscribers.",
      "The tracking context is managed by withTracking(effect, fn). The compiler wraps each JSX expression in a tracking scope, so <span>{count.value}</span> automatically subscribes the text node to count. No explicit dependency arrays needed.",
      "Computed values (compute()) layer on top. A computed re-evaluates its function only when its dependencies change, and it itself is a signal — so downstream computeds and DOM nodes react transitively.",
      "The batch() function groups multiple signal writes into a single flush. Inside a batch, writes are recorded but notifications are deferred until the outermost batch exits. A Set-based queue ensures each subscriber runs at most once per flush.",
      "The result: updating a single counter in a list of 10,000 items touches exactly one DOM text node. No tree walk, no reconciliation, no shouldComponentUpdate. Just a direct assignment.",
    ],
  },
  {
    slug: "ssr-hydration-architecture",
    title: "SSR & Hydration in Fast",
    excerpt:
      "A look at how Fast renders on the server and picks up reactivity on the client without re-rendering.",
    date: "2026-02-20",
    category: "deep-dive",
    readTime: "5 min read",
    content: [
      "Server-side rendering in Fast produces plain HTML strings. The h() function detects the SSR environment via an isSSR flag and emits markup instead of creating DOM nodes. No jsdom, no simulated browser — just string concatenation.",
      "The interesting part is hydration. When the client loads, it doesn't re-render the component tree. Instead, it walks the existing DOM and attaches reactive subscriptions to the nodes that were already rendered by the server.",
      "This is possible because Fast components are functions that run exactly once. There's no re-render cycle. The JSX compiler transforms expressions into tracking scopes that bind signals to DOM positions. On the server, these positions produce HTML. On the client, they find the existing nodes and subscribe.",
      "Style reconciliation is a subtle challenge. The server may inline computed styles as a style attribute string, but the client needs to manage individual style properties reactively. Fast's hydration layer parses the server-rendered style string and reconciles it with the reactive style object.",
      "Event handlers are attached during hydration but not during SSR — there's no one to click a button on the server. This keeps the SSR output clean and fast, while the client seamlessly adds interactivity.",
      "The payoff: First Contentful Paint is instant (HTML from the server), and Time to Interactive is minimal (no re-render, just subscription wiring).",
    ],
  },
  {
    slug: "fast-v0.1-hello-world",
    title: "Fast v0.1 — Hello World",
    excerpt:
      "The first public release of Fast: a Bun-first web framework with fine-grained reactivity and zero virtual DOM overhead.",
    date: "2026-02-10",
    category: "announcement",
    readTime: "4 min read",
    content: [
      "Today we're releasing Fast v0.1 — the first public version of a web framework we've been building from scratch on Bun.",
      "Fast is built on one core idea: components should run once, and updates should go directly to the DOM nodes that need them. No virtual DOM, no diffing, no re-renders. Every reactive value (state, computed, store) tracks its subscribers at the signal level.",
      "The v0.1 release includes the foundational primitives: state() for reactive values, store() for reactive objects with property-level tracking, and compute() for derived values that update lazily. Together with the batch() scheduler, these form a complete reactivity engine.",
      "The developer experience is TypeScript-first. Factory functions instead of classes. Closures instead of this. Explicit return types. The API is small enough to fit on a single page, but powerful enough to build real applications.",
      "The CLI (create-fast) scaffolds a project with file-based routing, SSR, and Tailwind CSS out of the box. Run bun create fast my-app and you're live in under a second.",
      "This is just the beginning. Next up: control flow components (<Show>, <For>, <Switch>), the query() primitive for async data, and form() for validation. Follow along on GitHub.",
    ],
  },
  {
    slug: "building-forms-without-rerenders",
    title: "Building Forms Without Re-Renders",
    excerpt:
      "How Fast's form() primitive handles validation, dirty tracking, and submission — all without re-running your component.",
    date: "2026-03-01",
    category: "tutorial",
    readTime: "5 min read",
    content: [
      "Forms are notoriously tricky in reactive frameworks. Every keystroke can trigger a cascade of re-renders for validation, error display, and submit button state. In Fast, none of that happens.",
      "The form() primitive takes a schema of fields — each with an initial value and optional validators. It returns a reactive form object with per-field signals for value, error, touched, and dirty state.",
      "When the user types into an email field, only the email value signal updates. The error signal recomputes (because it depends on the value), but only if the field has been touched. The submit button's disabled state is a compute() over all field errors — it updates only when the overall validity changes.",
      "Dirty tracking compares the current value against the initial value using Object.is(). This means resetting a field to its original value automatically clears the dirty flag — no manual bookkeeping.",
      "The form() primitive also provides a handleSubmit() function that sets a submitted flag and collects all values. If any field has errors, it marks all fields as touched so the user sees what needs fixing.",
      "The key insight: each field is an independent reactive graph. Typing in one field never touches another field's DOM nodes. In a form with 20 fields, updating one field causes exactly one text node update (the field's value) and potentially one error message toggle. Everything else stays frozen.",
    ],
  },
];

function getAllPosts(): BlogPost[] {
  return POSTS.slice().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

function getPostBySlug(slug: string): BlogPost | undefined {
  return POSTS.find((p) => p.slug === slug);
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export { CATEGORY_COLORS, CATEGORY_LABELS, formatDate, getAllPosts, getPostBySlug };
export type { BlogPost };
