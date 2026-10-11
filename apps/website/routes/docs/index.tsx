import { compute, state } from "@fast/core";

import { themeStore } from "../theme";

// ---------------------------------------------------------------------------
// Section definitions for sidebar navigation
// ---------------------------------------------------------------------------

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "getting-started", label: "Getting Started" },
  { id: "state", label: "state()" },
  { id: "store", label: "store()" },
  { id: "compute", label: "compute()" },
  { id: "query", label: "query()" },
  { id: "form", label: "form()" },
  { id: "show", label: "<Show>" },
  { id: "for", label: "<For>" },
  { id: "switch", label: "<Switch> / <Match>" },
  { id: "error-boundary", label: "<ErrorBoundary>" },
  { id: "portal", label: "<Portal>" },
  { id: "dynamic", label: "<Dynamic>" },
  { id: "events", label: "Events" },
  { id: "routing", label: "Routing" },
  { id: "rendering-modes", label: "Rendering Modes" },
  { id: "realtime", label: "Real-time" },
  { id: "database", label: "Database" },
  { id: "auth", label: "Authentication" },
];

// ---------------------------------------------------------------------------
// Active-section tracking
// ---------------------------------------------------------------------------

// Clears the 4rem sticky navbar with a little air, so an anchored heading is not hidden under it.
const HEADING_SCROLL_MARGIN = "5rem";
// A heading counts as the current section once its top passes this line, just below the margin.
const ACTIVE_LINE_PX = 96;
const CONTENT_END_ID = "docs-content-end";

function sectionFromHash(): string | undefined {
  const id = decodeURIComponent(window.location.hash.slice(1));
  return SECTIONS.some((s) => Object.is(s.id, id)) ? id : undefined;
}

// The last section is usually too short to scroll its heading up to the active line, so once
// the end of the docs content is on screen it wins.
function sectionAtTop(headings: HTMLElement[], contentEnd: HTMLElement | null): string {
  const last = headings.at(-1);
  if (last && contentEnd && contentEnd.getBoundingClientRect().top <= window.innerHeight) {
    return last.id;
  }
  let current = SECTIONS[0].id;
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top > ACTIVE_LINE_PX) break;
    current = heading.id;
  }
  return current;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function Code({ children }: { children: string }) {
  return (
    <pre
      style={{
        margin: "1rem 0",
        padding: "1rem 1.25rem",
        borderRadius: "0.5rem",
        background: themeStore.dark ? "#0f172a" : "#ffffff",
        border: "1px solid #1e293b",
        fontSize: "0.8125rem",
        fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
        color: themeStore.dark ? "#94a3b8" : "#475569",
        lineHeight: 1.7,
        overflowX: "auto",
        whiteSpace: "pre",
      }}
    >
      {children}
    </pre>
  );
}

function InlineCode({ children }: { children: string }) {
  return (
    <code
      style={{
        padding: "0.125rem 0.375rem",
        borderRadius: "0.25rem",
        background: themeStore.dark ? "rgba(56,189,248,0.1)" : "rgba(56,189,248,0.15)",
        color: themeStore.dark ? "#7dd3fc" : "#0284c7",
        fontSize: "0.875em",
        fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
      }}
    >
      {children}
    </code>
  );
}

function SectionHeading({ id, children }: { id: string; children: string | string[] }) {
  return (
    <h2
      id={id}
      style={{
        fontSize: "1.5rem",
        fontWeight: 700,
        color: themeStore.dark ? "#f1f5f9" : "#0f172a",
        marginTop: "3rem",
        marginBottom: "1rem",
        paddingTop: "1rem",
        borderTop: themeStore.dark ? "1px solid #1e293b" : "1px solid #e2e8f0",
        scrollMarginTop: HEADING_SCROLL_MARGIN,
        letterSpacing: "-0.025em",
      }}
    >
      {children}
    </h2>
  );
}

function Callout({ type, children }: { type: "info" | "tip" | "warn"; children: unknown }) {
  const colors = {
    info: {
      bg: "rgba(56,189,248,0.06)",
      border: themeStore.dark ? "#38bdf8" : "#0ea5e9",
      icon: "i",
      label: "Note",
    },
    tip: { bg: "rgba(52,211,153,0.06)", border: "#34d399", icon: "✓", label: "Tip" },
    warn: { bg: "rgba(251,191,36,0.06)", border: "#fbbf24", icon: "!", label: "Warning" },
  };
  const c = colors[type];
  return (
    <div
      style={{
        margin: "1rem 0",
        padding: "0.875rem 1rem",
        borderRadius: "0.5rem",
        borderLeft: `3px solid ${c.border}`,
        background: c.bg,
        fontSize: "0.875rem",
        color: themeStore.dark ? "#cbd5e1" : "#334155",
        lineHeight: 1.6,
      }}
    >
      <span style={{ fontWeight: 600, color: c.border, marginRight: "0.5rem" }}>{c.label}:</span>
      {children}
    </div>
  );
}

function PropTable({ rows }: { rows: Array<{ name: string; type: string; desc: string }> }) {
  return (
    <div
      style={{
        margin: "1rem 0",
        borderRadius: "0.5rem",
        border: "1px solid #1e293b",
        overflowX: "auto",
      }}
    >
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
        <thead>
          <tr style={{ background: themeStore.dark ? "#0f172a" : "#ffffff" }}>
            <th
              style={{
                textAlign: "left",
                padding: "0.625rem 1rem",
                color: "#64748b",
                fontWeight: 600,
                borderBottom: "1px solid #1e293b",
              }}
            >
              Property
            </th>
            <th
              style={{
                textAlign: "left",
                padding: "0.625rem 1rem",
                color: "#64748b",
                fontWeight: 600,
                borderBottom: "1px solid #1e293b",
              }}
            >
              Type
            </th>
            <th
              style={{
                textAlign: "left",
                padding: "0.625rem 1rem",
                color: "#64748b",
                fontWeight: 600,
                borderBottom: "1px solid #1e293b",
              }}
            >
              Description
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr>
              <td
                style={{
                  padding: "0.625rem 1rem",
                  color: themeStore.dark ? "#7dd3fc" : "#0284c7",
                  fontFamily: "monospace",
                  borderBottom: themeStore.dark
                    ? "1px solid rgba(30,41,59,0.5)"
                    : "1px solid rgba(226,232,240,0.8)",
                }}
              >
                {row.name}
              </td>
              <td
                style={{
                  padding: "0.625rem 1rem",
                  color: "#a78bfa",
                  fontFamily: "monospace",
                  borderBottom: themeStore.dark
                    ? "1px solid rgba(30,41,59,0.5)"
                    : "1px solid rgba(226,232,240,0.8)",
                }}
              >
                {row.type}
              </td>
              <td
                style={{
                  padding: "0.625rem 1rem",
                  color: themeStore.dark ? "#94a3b8" : "#475569",
                  borderBottom: themeStore.dark
                    ? "1px solid rgba(30,41,59,0.5)"
                    : "1px solid rgba(226,232,240,0.8)",
                }}
              >
                {row.desc}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Documentation page
// ---------------------------------------------------------------------------

export default function DocsPage() {
  const activeSection = state("overview");
  const sectionsOpen = state(false);
  let observer: IntersectionObserver | undefined;
  let toggleButton: HTMLButtonElement | undefined;

  function trackSections(): void {
    const fromHash = sectionFromHash();
    if (fromHash) activeSection.value = fromHash;
    window.addEventListener("hashchange", onHashChange);

    const headings = SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    const contentEnd = document.getElementById(CONTENT_END_ID);
    // The observer's first callback reports the load position; a deep link (/docs#auth) may
    // name a section the page cannot scroll to the top, so the hash wins until the user scrolls.
    let initialReport = true;
    observer = new IntersectionObserver(
      () => {
        const skip = initialReport && fromHash !== undefined;
        initialReport = false;
        if (skip) return;
        activeSection.value = sectionAtTop(headings, contentEnd);
      },
      { rootMargin: `-${ACTIVE_LINE_PX}px 0px 0px 0px`, threshold: [0, 1] },
    );
    for (const heading of headings) observer.observe(heading);
    if (contentEnd) observer.observe(contentEnd);
  }

  function closeSections(): void {
    sectionsOpen.value = false;
    // Keep keyboard users where they were instead of dropping focus on a now-hidden link.
    toggleButton?.focus();
  }

  function closeSectionsAfterPick(): void {
    sectionsOpen.value = false;
    // The link's default hash navigation runs after its click handlers and blurs to <body>,
    // since a heading is not focusable. Focus the toggle once that navigation is done, without
    // scrolling back up to it and undoing the jump to the section.
    requestAnimationFrame(() => toggleButton?.focus({ preventScroll: true }));
  }

  function onSidebarKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !sectionsOpen.value) return;
    closeSections();
  }

  function untrackSections(): void {
    observer?.disconnect();
    observer = undefined;
    window.removeEventListener("hashchange", onHashChange);
  }

  function onHashChange(): void {
    const fromHash = sectionFromHash();
    if (fromHash) activeSection.value = fromHash;
  }

  const activeLabel = compute(
    () => SECTIONS.find((s) => Object.is(s.id, activeSection.value))?.label ?? "",
  );

  return (
    <div
      class="flex flex-col gap-4 px-4 py-8 md:flex-row md:gap-8 md:px-6"
      style={{
        maxWidth: "80rem",
        margin: "0 auto",
        minHeight: "calc(100vh - 4rem)",
      }}
      onMount={trackSections}
      onUnmount={untrackSections}
    >
      {/* ---- Sidebar: a sticky column from md up, a collapsible bar below ---- */}
      <aside
        class="shrink-0 md:sticky md:top-20 md:h-[calc(100vh-7rem)] md:w-56 md:overflow-y-auto md:border-r md:pr-4"
        style={{
          borderColor: themeStore.dark ? "rgba(30,41,59,0.5)" : "rgba(226,232,240,0.8)",
        }}
        onKeyDown={onSidebarKeyDown}
      >
        <button
          type="button"
          class="flex w-full items-center justify-between md:hidden"
          onMount={(el: Node) => {
            if (el instanceof HTMLButtonElement) toggleButton = el;
          }}
          aria-expanded={sectionsOpen.value ? "true" : "false"}
          aria-controls="docs-sections"
          onClick={() => {
            sectionsOpen.value = !sectionsOpen.value;
          }}
          style={{
            padding: "0.625rem 0.875rem",
            borderRadius: "0.5rem",
            border: themeStore.dark ? "1px solid #1e293b" : "1px solid #e2e8f0",
            background: themeStore.dark ? "#0f172a" : "#ffffff",
            color: themeStore.dark ? "#e2e8f0" : "#0f172a",
            fontSize: "0.875rem",
            cursor: "pointer",
          }}
        >
          <span>On this page</span>
          <span style={{ color: themeStore.dark ? "#7dd3fc" : "#0284c7" }}>
            {activeLabel.value}
          </span>
        </button>
        <div class="hidden md:block" style={{ marginBottom: "1.5rem" }}>
          <span
            style={{
              fontSize: "0.6875rem",
              fontWeight: 700,
              color: "#64748b",
              textTransform: "uppercase",
              letterSpacing: "0.1em",
            }}
          >
            Documentation
          </span>
        </div>
        <nav
          id="docs-sections"
          aria-label="Documentation sections"
          data-open={sectionsOpen.value ? "true" : "false"}
          class="flex flex-col gap-0.5 max-md:mt-2 max-md:data-[open=false]:hidden"
        >
          {SECTIONS.map((s) => (
            <a
              href={`#${s.id}`}
              aria-current={activeSection.value === s.id ? "true" : "false"}
              onClick={() => {
                activeSection.value = s.id;
                if (sectionsOpen.value) closeSectionsAfterPick();
              }}
              style={{
                display: "block",
                padding: "0.375rem 0.75rem",
                borderRadius: "0.375rem",
                fontSize: "0.8125rem",
                color:
                  activeSection.value === s.id
                    ? themeStore.dark
                      ? "#7dd3fc"
                      : "#0284c7"
                    : themeStore.dark
                      ? "#94a3b8"
                      : "#475569",
                background:
                  activeSection.value === s.id
                    ? themeStore.dark
                      ? "rgba(56,189,248,0.08)"
                      : "rgba(56,189,248,0.15)"
                    : "transparent",
                textDecoration: "none",
                fontWeight: activeSection.value === s.id ? 500 : 400,
              }}
            >
              {s.label}
            </a>
          ))}
        </nav>
      </aside>

      {/* ---- Content ---- */}
      <div style={{ flex: 1, minWidth: 0, maxWidth: "52rem", paddingBottom: "4rem" }}>
        {/* Header */}
        <div style={{ marginBottom: "2rem" }}>
          <h1
            style={{
              fontSize: "2.25rem",
              fontWeight: 700,
              color: themeStore.dark ? "#f1f5f9" : "#0f172a",
              letterSpacing: "-0.025em",
              margin: "0 0 0.75rem",
              scrollMarginTop: HEADING_SCROLL_MARGIN,
            }}
          >
            Documentation
          </h1>
          <p style={{ fontSize: "1.0625rem", color: "#64748b", margin: 0, lineHeight: 1.6 }}>
            Everything you need to build reactive, full-stack applications with Fast.
          </p>
        </div>

        {/* ================================================================ */}
        {/* OVERVIEW */}
        {/* ================================================================ */}

        <SectionHeading id="overview">Overview</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast is a complete web framework built on Bun. Its core idea is{" "}
          <strong style={{ color: themeStore.dark ? "#f1f5f9" : "#0f172a" }}>
            fine-grained reactivity
          </strong>{" "}
          — your components execute once, and only the specific DOM nodes that depend on changed
          data are updated. There is no virtual DOM, no diffing pass, and no manual memoization.
        </p>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Unlike frameworks that re-run your component function on every state change, Fast compiles
          your JSX into direct DOM operations wired to reactive signals. The result is predictable
          performance that does not degrade as your component tree grows.
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "0.75rem",
            margin: "1.5rem 0",
          }}
        >
          {[
            {
              title: "Fine-grained updates",
              desc: "Only the DOM nodes that read a signal are touched when that signal changes.",
            },
            {
              title: "Run-once components",
              desc: "Component functions execute a single time. No re-renders, no stale closures.",
            },
            {
              title: "Full-stack by default",
              desc: "Routing, SSR, database, auth, and real-time are all built in.",
            },
            {
              title: "Bun-native",
              desc: "Built on Bun's runtime, bundler, test runner, and SQLite driver.",
            },
          ].map((item) => (
            <div
              style={{
                padding: "1rem",
                borderRadius: "0.5rem",
                background: themeStore.dark ? "#0f172a" : "#ffffff",
                border: "1px solid #1e293b",
              }}
            >
              <h4
                style={{
                  margin: "0 0 0.375rem",
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  color: themeStore.dark ? "#38bdf8" : "#0ea5e9",
                }}
              >
                {item.title}
              </h4>
              <p
                style={{
                  margin: 0,
                  fontSize: "0.8125rem",
                  color: themeStore.dark ? "#94a3b8" : "#475569",
                  lineHeight: 1.5,
                }}
              >
                {item.desc}
              </p>
            </div>
          ))}
        </div>

        {/* ================================================================ */}
        {/* GETTING STARTED */}
        {/* ================================================================ */}

        <SectionHeading id="getting-started">Getting Started</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Create a new Fast project and start the dev server in three commands:
        </p>

        <Code>{`bun create fast my-app
cd my-app
bun fast dev`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          This scaffolds a project with the recommended structure:
        </p>

        <Code>{`my-app/
  routes/
    _layout.tsx        # Root layout — wraps every page
    index.tsx          # Home page (/)
    dashboard/
      _layout.tsx      # Nested layout
      index.tsx        # /dashboard
      users.tsx        # /dashboard/users, plus GET/POST exports for the API
      users/
        [id].tsx       # /dashboard/users/:id
  db/
    index.ts           # Database config
    schema.ts          # Table definitions
  auth.config.ts       # Auth providers
  server.ts            # Server entry point`}</Code>

        <Callout type="info">
          Fast uses file-based routing. Drop a file with a default export into{" "}
          <InlineCode>routes/</InlineCode>
          and a route is automatically registered. Only <InlineCode>index</InlineCode> adds no URL
          segment.
        </Callout>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Every component is a regular function that returns JSX. The key difference from React:
          your function body runs{" "}
          <strong style={{ color: themeStore.dark ? "#f1f5f9" : "#0f172a" }}>exactly once</strong>.
        </p>

        <Code>{`import { state } from "fast";

function Counter() {
  const count = state(0);
  console.log("I run once, not on every click");

  return (
    <button onClick={() => count.value++}>
      Clicked {count.value} times
    </button>
  );
}`}</Code>

        {/* ================================================================ */}
        {/* STATE */}
        {/* ================================================================ */}

        <SectionHeading id="state">state() — Reactive Values</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>state(initial)</InlineCode> creates a reactive value container. Read and write
          through <InlineCode>.value</InlineCode>. When the value changes, every DOM node or{" "}
          <InlineCode>compute()</InlineCode> that read it is notified automatically.
        </p>

        <Code>{`import { state } from "fast";

const count = state(0);

// Read
console.log(count.value); // 0

// Write — triggers all subscribers
count.value = 1;

// Subscribe to changes outside JSX
const unsub = count.subscribe((next) => {
  console.log("count is now", next);
});

// Clean up
unsub();`}</Code>

        <PropTable
          rows={[
            {
              name: ".value",
              type: "T",
              desc: "Read or write the current value. Writing triggers subscribers.",
            },
            {
              name: ".subscribe(fn)",
              type: "(next: T) => void",
              desc: "Register a callback. Returns an unsubscribe function.",
            },
            {
              name: ".peek()",
              type: "T",
              desc: "Read the value without registering as a dependency.",
            },
          ]}
        />

        <Callout type="tip">
          <InlineCode>state()</InlineCode> uses <InlineCode>Object.is()</InlineCode> for equality.
          Setting the same value twice does not trigger an update.
        </Callout>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          State works at module level — it is not tied to component lifecycle. This means global
          state is just a module-level <InlineCode>state()</InlineCode>:
        </p>

        <Code>{`// stores/theme.ts
export const theme = state<"light" | "dark">("dark");

// Any component can import and use it
import { theme } from "./stores/theme";

function Header() {
  return <div class={theme.value === "dark" ? "bg-slate-900" : "bg-white"}>
    <button onClick={() => {
      theme.value = theme.value === "dark" ? "light" : "dark";
    }}>Toggle theme</button>
  </div>;
}`}</Code>

        {/* ================================================================ */}
        {/* STORE */}
        {/* ================================================================ */}

        <SectionHeading id="store">store() — Reactive Objects</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>store(object)</InlineCode> returns a deeply reactive Proxy. Unlike{" "}
          <InlineCode>state()</InlineCode>, you access properties directly — no{" "}
          <InlineCode>.value</InlineCode> wrapper. Each property is tracked independently, so
          changing <InlineCode>user.name</InlineCode> will not trigger updates for UI that only
          reads <InlineCode>user.email</InlineCode>.
        </p>

        <Code>{`import { store } from "fast";

const user = store({
  name: "Alice",
  email: "alice@example.com",
  address: { city: "NYC", zip: "10001" },
});

// Property-level reactivity
user.name = "Bob";           // only name subscribers notified
user.address.city = "LA";    // only address.city subscribers notified

// Arrays too
const todos = store([
  { id: 1, text: "Learn Fast", done: false },
  { id: 2, text: "Build an app", done: false },
]);

todos.push({ id: 3, text: "Deploy", done: false }); // length subscribers notified
todos[0].done = true;                                 // index 0 subscribers notified`}</Code>

        <PropTable
          rows={[
            {
              name: "property access",
              type: "T[K]",
              desc: "Read a property — registers the current compute as a dependency.",
            },
            {
              name: "property assign",
              type: "void",
              desc: "Write a property — notifies subscribers of that specific path.",
            },
            {
              name: "Array methods",
              type: "varies",
              desc: "push, pop, splice, etc. — all trigger appropriate notifications.",
            },
          ]}
        />

        <Callout type="info">
          By default, nested objects are recursively proxied on first access (lazy). Use{" "}
          <InlineCode>{"store(obj, { shallow: true })"}</InlineCode> to disable deep tracking when
          you only need top-level property reactivity.
        </Callout>

        {/* ================================================================ */}
        {/* COMPUTE */}
        {/* ================================================================ */}

        <SectionHeading id="compute">compute() — Derived State</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>compute(getter)</InlineCode> creates a read-only reactive value derived from
          other signals. It automatically tracks which signals the getter reads and only
          re-evaluates when those specific dependencies change.
        </p>

        <Code>{`import { state, compute } from "fast";

const firstName = state("John");
const lastName = state("Doe");

const fullName = compute(() => firstName.value + " " + lastName.value);

console.log(fullName.value); // "John Doe"

firstName.value = "Jane";
console.log(fullName.value); // "Jane Doe" — recomputed automatically`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Computed values are{" "}
          <strong style={{ color: themeStore.dark ? "#f1f5f9" : "#0f172a" }}>lazy</strong> — the
          getter does not run until <InlineCode>.value</InlineCode> is first read. They are also{" "}
          <strong style={{ color: themeStore.dark ? "#f1f5f9" : "#0f172a" }}>memoized</strong> —
          reading the value multiple times without a dependency change returns the cached result.
        </p>

        <Code>{`const count = state(0);
const isEven = compute(() => count.value % 2 === 0);
const parity = compute(() => isEven.value ? "even" : "odd");

// Nested computes track independently
// Changing count → recomputes isEven → recomputes parity
// But only if the result actually changed`}</Code>

        <Callout type="tip">
          The compiler automatically wraps dynamic JSX expressions in{" "}
          <InlineCode>compute()</InlineCode>. You rarely need to call it manually in templates — it
          is mainly useful for defining shared derived values outside JSX.
        </Callout>

        {/* ================================================================ */}
        {/* QUERY */}
        {/* ================================================================ */}

        <SectionHeading id="query">query() — Async Data</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>query(asyncGetter)</InlineCode> manages the lifecycle of asynchronous
          operations. It tracks loading, error, and success states reactively, and automatically
          re-fetches when its reactive dependencies change.
        </p>

        <Code>{`import { query } from "fast";

const users = query(() =>
  fetch("/api/users").then(r => r.json())
);

// Reactive state
users.data     // T | null — the resolved value
users.error    // Error | null
users.loading  // boolean
users.state    // "idle" | "loading" | "success" | "error"

// Manual controls
users.refetch();           // trigger a re-fetch
users.mutate(newData);     // optimistic update`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          When a query reads reactive values inside its getter, it automatically re-fetches when
          those values change. In-flight requests are cancelled via{" "}
          <InlineCode>AbortController</InlineCode>.
        </p>

        <Code>{`const userId = state(1);

// Auto-refetches when userId changes
const user = query(() =>
  fetch(\`/api/users/\${userId.value}\`).then(r => r.json())
);

// Previous data remains visible during re-fetch (stale-while-revalidate)
userId.value = 2; // triggers new fetch, user.data shows old user until new one loads`}</Code>

        <PropTable
          rows={[
            {
              name: ".data",
              type: "T | null",
              desc: "Resolved value. Narrowed to T when state is 'success'.",
            },
            { name: ".error", type: "Error | null", desc: "Rejection reason if the query failed." },
            { name: ".loading", type: "boolean", desc: "True during initial load or re-fetch." },
            {
              name: ".state",
              type: "string",
              desc: "Discriminated union: 'idle' | 'loading' | 'success' | 'error'.",
            },
            { name: ".refetch()", type: "void", desc: "Manually trigger a re-fetch." },
            {
              name: ".mutate(data)",
              type: "void",
              desc: "Optimistic update — auto-reverts on error.",
            },
          ]}
        />

        <Callout type="info">
          During SSR, queries are awaited synchronously and their results are inlined into the HTML.
          The client does not re-fetch data that was already resolved on the server.
        </Callout>

        {/* ================================================================ */}
        {/* FORM */}
        {/* ================================================================ */}

        <SectionHeading id="form">form() — Form State</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>form(config)</InlineCode> creates a reactive form with validation,
          dirty/touched tracking, and submit handling. Each field is a reactive object with its own
          value, error, and metadata.
        </p>

        <Code>{`import { form } from "fast";

const login = form({
  validateOn: "blur+change",
  fields: {
    email: {
      value: "",
      validate: (v) => /^\\S+@\\S+\\.\\S+$/.test(v) ? null : "Invalid email",
    },
    password: {
      value: "",
      validate: (v) => v.length >= 8 ? null : "Min 8 characters",
    },
  },
  onSubmit: async (values) => {
    await fetch("/auth/sign-in", {
      method: "POST",
      body: JSON.stringify(values),
    });
  },
});`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Each field exposes reactive properties:
        </p>

        <PropTable
          rows={[
            { name: "field.value", type: "T", desc: "Current field value — reactive." },
            {
              name: "field.error",
              type: "string | null",
              desc: "Validation error message, or null if valid.",
            },
            {
              name: "field.touched",
              type: "boolean",
              desc: "True after the field has been blurred.",
            },
            { name: "field.dirty", type: "boolean", desc: "True if value differs from initial." },
            {
              name: "form.valid",
              type: "boolean",
              desc: "Computed — true when all fields pass validation.",
            },
            { name: "form.submitting", type: "boolean", desc: "True while onSubmit is executing." },
            {
              name: "form.submit()",
              type: "Promise",
              desc: "Validate all fields and run onSubmit if valid.",
            },
            { name: "form.reset()", type: "void", desc: "Reset all fields to initial values." },
          ]}
        />

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Two-way binding eliminates boilerplate:
        </p>

        <Code>{`// The bind attribute wires value + onChange automatically
<input bind={login.email} type="email" />
<span>{login.email.error}</span>

<input bind={login.password} type="password" />
<span>{login.password.error}</span>

<button
  disabled={login.submitting}
  onClick={() => login.submit()}
>
  {login.submitting ? "Signing in..." : "Sign in"}
</button>`}</Code>

        <Callout type="tip">
          Validation modes can be set globally or per-field: <InlineCode>"blur"</InlineCode>,{" "}
          <InlineCode>"change"</InlineCode>, <InlineCode>"submit"</InlineCode>, or{" "}
          <InlineCode>"blur+change"</InlineCode>.
        </Callout>

        {/* ================================================================ */}
        {/* SHOW */}
        {/* ================================================================ */}

        <SectionHeading id="show">{"<Show>"} — Conditional Rendering</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<Show>"}</InlineCode> mounts or unmounts its children based on a reactive
          condition. Unlike a ternary in JSX, <InlineCode>{"<Show>"}</InlineCode> avoids recreating
          DOM nodes on every toggle — it preserves the subtree and only inserts or removes it.
        </p>

        <Code>{`import { state } from "fast";

const isLoggedIn = state(false);

<Show when={isLoggedIn.value} fallback={<LoginButton />}>
  <UserMenu />
</Show>`}</Code>

        <PropTable
          rows={[
            {
              name: "when",
              type: "boolean",
              desc: "The reactive condition. Children mount when true.",
            },
            {
              name: "fallback",
              type: "JSX.Element?",
              desc: "Optional element shown when condition is false.",
            },
          ]}
        />

        <Callout type="info">
          <InlineCode>{"<Show>"}</InlineCode> cleanly unmounts children when the condition becomes
          false, running any <InlineCode>onUnmount</InlineCode> lifecycle handlers.
        </Callout>

        {/* ================================================================ */}
        {/* FOR */}
        {/* ================================================================ */}

        <SectionHeading id="for">{"<For>"} — List Rendering</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<For>"}</InlineCode> renders a reactive list with keyed reconciliation. When
          items are added, removed, or reordered, only the affected DOM nodes change — the rest stay
          untouched.
        </p>

        <Code>{`import { store } from "fast";

const items = store([
  { id: 1, text: "First" },
  { id: 2, text: "Second" },
  { id: 3, text: "Third" },
]);

<For each={items} key="id">
  {(item) => (
    <div>
      <span>{item.text}</span>
      <button onClick={() => {
        const idx = items.findIndex(i => i.id === item.id);
        items.splice(idx, 1);
      }}>Remove</button>
    </div>
  )}
</For>`}</Code>

        <PropTable
          rows={[
            { name: "each", type: "T[]", desc: "The reactive array to iterate over." },
            {
              name: "key",
              type: "keyof T",
              desc: "Property used for identity-based reconciliation.",
            },
            {
              name: "children",
              type: "(item: T) => JSX",
              desc: "Render function called for each item.",
            },
          ]}
        />

        {/* ================================================================ */}
        {/* SWITCH */}
        {/* ================================================================ */}

        <SectionHeading id="switch">{"<Switch> / <Match>"} — Multi-branch</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<Switch>"}</InlineCode> evaluates <InlineCode>{"<Match>"}</InlineCode>{" "}
          conditions in order and renders the first one that passes. Functionally similar to a
          switch statement, but reactive — the rendered branch updates automatically when the
          condition changes.
        </p>

        <Code>{`import { state } from "fast";

const status = state<"loading" | "success" | "error">("loading");

<Switch>
  <Match when={status.value === "loading"}>
    <Spinner />
  </Match>
  <Match when={status.value === "success"}>
    <SuccessIcon />
  </Match>
  <Match when={status.value === "error"}>
    <ErrorMessage />
  </Match>
</Switch>`}</Code>

        {/* ================================================================ */}
        {/* ERROR BOUNDARY */}
        {/* ================================================================ */}

        <SectionHeading id="error-boundary">{"<ErrorBoundary>"} — Error Handling</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<ErrorBoundary>"}</InlineCode> catches errors from its subtree: a throw
          while the children build, and a throw later from a <InlineCode>compute()</InlineCode> or a{" "}
          <InlineCode>.subscribe()</InlineCode> callback created inside it, including{" "}
          <InlineCode>onBeforeRender</InlineCode> and <InlineCode>onRender</InlineCode> hooks and{" "}
          <InlineCode>form()</InlineCode> validators run on change or blur. The subtree is swapped
          for the fallback once, and the error does not reach whatever wrote the signal. Nested
          boundaries catch innermost first, and a fallback that throws goes to the next boundary
          out. A boundary owns what it built: a compute created in boundary A and shown in B is
          caught by A. A hidden branch, a removed row or a fallback thrown away by{" "}
          <InlineCode>reset()</InlineCode> is retired, and a later throw from it is dropped. Event
          handlers, timers and promises are not caught, as in React: for async work read{" "}
          <InlineCode>query().error</InlineCode>.
        </p>

        <Code>{`<ErrorBoundary fallback={(err, reset) => (
  <div>
    <h3>Something went wrong</h3>
    <p>{err.message}</p>
    <button onClick={reset}>Try again</button>
  </div>
)}>
  <RiskyComponent />
</ErrorBoundary>`}</Code>

        <PropTable
          rows={[
            {
              name: "fallback",
              type: "(err: Error, reset: () => void) => JSX",
              desc: "Called with the caught error. reset() rebuilds the children.",
            },
            { name: "children", type: "JSX.Element", desc: "The subtree to protect." },
          ]}
        />

        {/* ================================================================ */}
        {/* PORTAL */}
        {/* ================================================================ */}

        <SectionHeading id="portal">{"<Portal>"} — DOM Teleportation</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<Portal>"}</InlineCode> renders its children into a different DOM node than
          where it appears in the component tree. Useful for modals, tooltips, and dropdowns that
          need to break out of overflow or z-index contexts.
        </p>

        <Code>{`// Renders children into <body> by default
<Portal>
  <div class="modal-overlay">
    <div class="modal">Modal content</div>
  </div>
</Portal>

// Or into a named target
<PortalTarget name="sidebar" />
<Portal to="sidebar">
  <SidebarContent />
</Portal>`}</Code>

        {/* ================================================================ */}
        {/* DYNAMIC */}
        {/* ================================================================ */}

        <SectionHeading id="dynamic">{"<Dynamic>"} — PPR Boundaries</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>{"<Dynamic>"}</InlineCode> defines a Partial Pre-Rendering boundary. The
          content outside <InlineCode>{"<Dynamic>"}</InlineCode> is pre-rendered as a static shell
          at build time and served from a CDN. The content inside is filled at request time on the
          server.
        </p>

        <Code>{`function ProductPage() {
  return (
    <div>
      <ProductDetails />           {/* pre-rendered at build time */}
      <Dynamic fallback={<Skeleton />}>
        <PersonalizedPrice />      {/* filled at request time */}
      </Dynamic>
      <Dynamic client>
        <HeavyChart />             {/* client-only, never SSR'd */}
      </Dynamic>
    </div>
  );
}`}</Code>

        <PropTable
          rows={[
            {
              name: "fallback",
              type: "JSX.Element?",
              desc: "Shown in the static shell while waiting for dynamic content.",
            },
            {
              name: "client",
              type: "boolean?",
              desc: "When true, children are rendered only on the client (never SSR'd).",
            },
          ]}
        />

        {/* ================================================================ */}
        {/* EVENTS */}
        {/* ================================================================ */}

        <SectionHeading id="events">Events</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast uses root-level event delegation — a single listener per event type at the document
          root. Both camelCase and native casing are supported.
        </p>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          DOM Events
        </h3>

        <Code>{`<button onClick={handler} />     // camelCase
<button onclick={handler} />     // native casing — both work`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Every handler, DOM or synthetic, knows its element. In a <code>function</code>,{" "}
          <code>this</code> is the element, as for a native listener. The element is also the last
          argument, so arrow functions get it as <code>(event, el)</code>. During a delegated
          handler <code>event.currentTarget</code> is the element too. Both are typed per tag.
        </p>

        <Code>{`<input onInput={(event, el) => (draft.value = el.value)} />
<input onInput={function (event) { draft.value = this.value; }} />
<div onClickOutside={(event, el) => (el.hidden = true)} />`}</Code>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Delegated events bubble as in the DOM: nested handlers for the same event all run,
          innermost first, until one calls <code>event.stopPropagation()</code> or{" "}
          <code>event.stopImmediatePropagation()</code>.
        </p>

        <Code>{`<div onClick={() => openCard()}>
  <button onClick={(event) => { event.stopPropagation(); remove(); }}>Delete</button>
</div>`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Lifecycle Events
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Attached to individual elements. Non-bubbling. Run on the scheduler, not during render.
        </p>

        <Code>{`<div
  onMount={() => console.log("Inserted into DOM")}
  onUnmount={() => console.log("Removed from DOM")}
  onRender={() => console.log("After each reactive update")}
/>`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Synthetic Events
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Higher-level events built on native APIs. Configurable via modifiers.
        </p>

        <div
          style={{
            margin: "1rem 0",
            borderRadius: "0.5rem",
            border: "1px solid #1e293b",
            overflowX: "auto",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
            <thead>
              <tr style={{ background: themeStore.dark ? "#0f172a" : "#ffffff" }}>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Event
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Description
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                { event: "onValueChange", desc: "Fires only when value differs from previous" },
                { event: "onDebouncedChange", desc: "Debounced input, configurable delay" },
                { event: "onTrimmedChange", desc: "Fires with whitespace-stripped value" },
                { event: "onClickOutside", desc: "Click detected outside element subtree" },
                { event: "onLongPress", desc: "Sustained press, configurable duration" },
                {
                  event: "onVisible / onHidden",
                  desc: "IntersectionObserver — viewport enter/leave",
                },
                { event: "onResize", desc: "ResizeObserver — element dimension change" },
                {
                  event: "onFocusWithin / onBlurWithin",
                  desc: "Focus enters/leaves element subtree",
                },
              ].map((row) => (
                <tr>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#7dd3fc" : "#0284c7",
                      fontFamily: "monospace",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.event}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#94a3b8" : "#475569",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.desc}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ================================================================ */}
        {/* ROUTING */}
        {/* ================================================================ */}

        <SectionHeading id="routing">Routing</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast supports both file-based and config-based routing. File-based routing is the default
          — drop a file with a default export into <InlineCode>routes/</InlineCode> and it becomes a
          route.
        </p>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Fast.url — Reactive URL
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          <InlineCode>Fast.url</InlineCode> is a reactive singleton representing the current URL.
          Every property is a reactive signal.
        </p>

        <Code>{`Fast.url.href       // full URL — writable, triggers navigation
Fast.url.pathname   // path only
Fast.url.query      // parsed query object
Fast.url.params     // matched route params
Fast.url.hash       // hash fragment
Fast.url.pending    // true during navigation

// Navigate by mutation
Fast.url.href.value = "/users/2";`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Enhanced {"<a>"} Tags
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          The compiler enhances native anchor tags with SPA navigation, prefetching, and active
          state matching. No special <InlineCode>{"<Link>"}</InlineCode> component needed.
        </p>

        <Code>{`<a
  href="/dashboard"
  prefetch                // preload route chunk on hover
  match="exact"           // active matching strategy
  data-active="active"    // class applied when route is active
>
  Dashboard
</a>`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Layouts
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Layouts wrap pages and persist across navigation. The root layout mounts once and never
          unmounts. Nested layouts mount per route group.
        </p>

        <Code>{`// routes/_layout.tsx — root layout
export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        <Navbar />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}

// routes/dashboard/layout.tsx — nested layout
export default function DashboardLayout({ children }) {
  return (
    <div class="dashboard">
      <Sidebar />
      <div class="content">{children}</div>
    </div>
  );
}`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Route Guards
        </h3>

        <Code>{`// Built-in guards
guard: auth.required           // must be signed in
guard: auth.role("admin")      // role check

// Custom guard
guard: async ({ cookies }) => {
  if (!isAuthorized(cookies)) return redirect("/login");
}`}</Code>

        {/* ================================================================ */}
        {/* RENDERING MODES */}
        {/* ================================================================ */}

        <SectionHeading id="rendering-modes">Rendering Modes</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast supports four rendering modes. The compiler can auto-detect the appropriate mode by
          analyzing each page's dependency chain, or you can set it explicitly.
        </p>

        <div
          style={{
            margin: "1rem 0",
            borderRadius: "0.5rem",
            border: "1px solid #1e293b",
            overflowX: "auto",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
            <thead>
              <tr style={{ background: themeStore.dark ? "#0f172a" : "#ffffff" }}>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Mode
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  When
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Best for
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                { mode: "static", when: "Build time", best: "Marketing, blog, docs" },
                {
                  mode: "isr",
                  when: "Build + revalidate",
                  best: "Content that updates periodically",
                },
                {
                  mode: "ppr",
                  when: "Build shell + request holes",
                  best: "Personalized pages with static shells",
                },
                { mode: "ssr", when: "Every request", best: "Dashboards, auth-gated pages" },
              ].map((row) => (
                <tr>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#7dd3fc" : "#0284c7",
                      fontFamily: "monospace",
                      fontWeight: 600,
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.mode}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#94a3b8" : "#475569",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.when}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#94a3b8" : "#475569",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.best}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Auto-detection Rules
        </h3>

        <Code>{`// No query() or runtime signals → static
function AboutPage() {
  return <div>About us</div>;
}

// query() with no runtime deps → static (data fetched at build)
function BlogPage() {
  const posts = query(() => fetchPosts());
  return <For each={posts.data}>{...}</For>;
}

// query() depends on URL params → ppr
function ProductPage() {
  const product = query(() => fetchProduct(Fast.url.params.id));
  return <div>{product.data?.name}</div>;
}

// Depends on auth/session → ssr
function DashboardPage() {
  const data = query(() => fetchDashboard(Fast.server?.user));
  return <div>{data.data?.stats}</div>;
}`}</Code>

        {/* ================================================================ */}
        {/* REALTIME */}
        {/* ================================================================ */}

        <SectionHeading id="realtime">Real-time</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast provides two real-time primitives: <InlineCode>live()</InlineCode> for
          server-to-client streaming via SSE, and <InlineCode>channel()</InlineCode> for
          bidirectional WebSocket communication.
        </p>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          live() — Server-Sent Events
        </h3>

        <Code>{`// Client
const feed = live("/api/feed", {
  reconnect: {
    maxAttempts: 10,
    backoff: "exponential",
    maxDelay: 30_000,
    jitter: true,
  },
});

feed.data      // reactive — updates on each SSE event
feed.state     // "connecting" | "connected" | "reconnecting" | "disconnected"
feed.on("update", (data) => { /* handle event */ });
feed.close();

// Server (a GET export)
export async function GET({ sse }) {
  return sse(async (emit, { lastEventId }) => {
    if (lastEventId) {
      const missed = await db.getEventsSince(lastEventId);
      missed.forEach(e => emit("update", e.data, { id: e.id }));
    }
    const unsub = db.subscribe("feed", (change) =>
      emit("update", change, { id: change.id })
    );
    return unsub; // cleanup
  });
}`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          channel() — WebSocket
        </h3>

        <Code>{`// Client — typed events
type ChatEvents = {
  message:  { text: string; userId: string };
  typing:   { userId: string };
  presence: { users: string[] };
};

const ws = channel<ChatEvents>("/chat/room-1", {
  queue: { enabled: true, maxSize: 100, strategy: "drop-old" },
});

ws.send("message", { text: "Hello", userId: "1" });
ws.on("message", (msg) => messages.push(msg));

// Server (a socket export in routes/chat/[roomId].tsx)
export const socket = defineSocket({
  open(ws) {
    ws.join(ws.params.roomId);
    ws.broadcast(ws.params.roomId, {
      type: "presence",
      users: getOnlineUsers(),
    });
  },
  message(ws, event) {
    ws.broadcast(ws.params.roomId, event);
  },
  close(ws) {
    ws.leave(ws.params.roomId);
  },
});`}</Code>

        <Callout type="tip">
          Use <InlineCode>live()</InlineCode> when only the server needs to push data (dashboards,
          feeds). Use <InlineCode>channel()</InlineCode> when both sides need to send messages
          (chat, collaboration).
        </Callout>

        {/* ================================================================ */}
        {/* DATABASE */}
        {/* ================================================================ */}

        <SectionHeading id="database">Database</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast wraps Drizzle ORM and provides database adapters for SQLite (Bun native), PostgreSQL,
          MySQL, and LibSQL (Turso). Zero config for development — SQLite works out of the box.
        </p>

        <Code>{`// db/index.ts
import { createDb } from "fast/db";
import { schema } from "./schema";

export const db = createDb({
  adapter: Bun.env.DB_ADAPTER ?? "sqlite",
  schema,
  url: Bun.env.DATABASE_URL ?? "fast.db",
});`}</Code>

        <Code>{`// db/schema.ts
import { table, text, integer, timestamp } from "fast/db";

export const users = table("users", {
  id:        integer().primaryKey().autoincrement(),
  name:      text().notNull(),
  email:     text().unique().notNull(),
  createdAt: timestamp().defaultNow(),
});

export const posts = table("posts", {
  id:       integer().primaryKey().autoincrement(),
  title:    text().notNull(),
  content:  text(),
  authorId: integer().references(() => users.id),
});`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          CLI Commands
        </h3>

        <Code>{`bun fast db:push       # Sync schema to database (dev)
bun fast db:migrate    # Generate and run migrations (prod)
bun fast db:rollback   # Revert last migration
bun fast db:seed       # Run db/seed.ts
bun fast db:studio     # Open Drizzle Studio`}</Code>

        <div
          style={{
            margin: "1rem 0",
            borderRadius: "0.5rem",
            border: "1px solid #1e293b",
            overflowX: "auto",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
            <thead>
              <tr style={{ background: themeStore.dark ? "#0f172a" : "#ffffff" }}>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Adapter
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Driver
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "0.625rem 1rem",
                    color: "#64748b",
                    fontWeight: 600,
                    borderBottom: "1px solid #1e293b",
                  }}
                >
                  Use case
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                { adapter: "sqlite", driver: "bun:sqlite", use: "Dev, edge, small apps" },
                { adapter: "postgres", driver: "postgres.js", use: "Production" },
                { adapter: "mysql", driver: "mysql2", use: "Production" },
                { adapter: "libsql", driver: "libsql", use: "Turso edge SQLite" },
              ].map((row) => (
                <tr>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#7dd3fc" : "#0284c7",
                      fontFamily: "monospace",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.adapter}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#94a3b8" : "#475569",
                      fontFamily: "monospace",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.driver}
                  </td>
                  <td
                    style={{
                      padding: "0.625rem 1rem",
                      color: themeStore.dark ? "#94a3b8" : "#475569",
                      borderBottom: themeStore.dark
                        ? "1px solid rgba(30,41,59,0.5)"
                        : "1px solid rgba(226,232,240,0.8)",
                    }}
                  >
                    {row.use}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ================================================================ */}
        {/* AUTH */}
        {/* ================================================================ */}

        <SectionHeading id="auth">Authentication</SectionHeading>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Fast wraps Better Auth to provide authentication with zero boilerplate. Configure
          providers, and routes plus reactive client state are generated automatically.
        </p>

        <Code>{`// auth.config.ts
import { createAuth, email, google, github, magicLink } from "fast/auth";

export const auth = createAuth({
  providers: [
    email({ verification: true, passwordReset: true }),
    google({
      clientId: Bun.env.GOOGLE_CLIENT_ID,
      clientSecret: Bun.env.GOOGLE_CLIENT_SECRET,
    }),
    github({
      clientId: Bun.env.GITHUB_CLIENT_ID,
      clientSecret: Bun.env.GITHUB_CLIENT_SECRET,
    }),
    magicLink(),
  ],
  session: {
    adapter: "cookie",
    maxAge: 60 * 60 * 24 * 7, // 7 days
  },
});`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Auto-generated Routes
        </h3>

        <Code>{`POST  /auth/sign-up/email
POST  /auth/sign-in/email
POST  /auth/sign-out
GET   /auth/session
GET   /auth/callback/:provider
POST  /auth/magic-link/send
POST  /auth/otp/send
POST  /auth/otp/verify
POST  /auth/password/reset
POST  /auth/password/reset/confirm`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Reactive Auth State
        </h3>

        <p
          style={{
            color: themeStore.dark ? "#cbd5e1" : "#334155",
            lineHeight: 1.7,
            margin: "0.75rem 0",
          }}
        >
          Auth state is exposed as reactive signals, so your UI updates automatically when the user
          signs in or out.
        </p>

        <Code>{`auth.user       // store() — current user or null
auth.session    // store() — current session or null
auth.signedIn   // compute() — boolean
auth.loading    // state() — true during initial check

// In JSX
<Show when={auth.signedIn.value}>
  <UserMenu />
</Show>

<Show when={!auth.signedIn.value}>
  <a href="/login">Sign in</a>
</Show>`}</Code>

        <h3
          style={{
            fontSize: "1.125rem",
            fontWeight: 600,
            color: themeStore.dark ? "#e2e8f0" : "#1e293b",
            margin: "1.5rem 0 0.75rem",
          }}
        >
          Built-in UI Components
        </h3>

        <Code>{`<SignIn
  providers={["google", "github", "email"]}
  redirectTo="/dashboard"
/>

<SignUp
  providers={["google", "email"]}
  redirectTo="/onboarding"
/>

<UserMenu>
  <UserAvatar />
  <UserName />
  <SignOutButton />
</UserMenu>`}</Code>

        <Callout type="info">
          Auth UI components follow the project's design system. Style them with regular CSS classes
          or override via the <InlineCode>class</InlineCode> attribute.
        </Callout>

        {/* ================================================================ */}
        {/* END */}
        {/* ================================================================ */}

        <div
          style={{
            marginTop: "4rem",
            padding: "2rem",
            borderRadius: "0.75rem",
            background: "linear-gradient(135deg, rgba(56,189,248,0.08), rgba(167,139,250,0.08))",
            border: "1px solid #1e293b",
            textAlign: "center",
          }}
        >
          <h3
            style={{
              fontSize: "1.25rem",
              fontWeight: 700,
              color: themeStore.dark ? "#f1f5f9" : "#0f172a",
              margin: "0 0 0.5rem",
            }}
          >
            Ready to build?
          </h3>
          <p
            style={{
              color: themeStore.dark ? "#94a3b8" : "#475569",
              margin: "0 0 1.25rem",
              fontSize: "0.9375rem",
            }}
          >
            Explore the interactive examples to see these APIs in action.
          </p>
          <a
            href="/examples"
            style={{
              display: "inline-block",
              padding: "0.75rem 1.5rem",
              borderRadius: "0.5rem",
              background: themeStore.dark ? "#38bdf8" : "#0ea5e9",
              color: "#020617",
              fontWeight: 600,
              fontSize: "0.875rem",
              textDecoration: "none",
            }}
          >
            View Examples
          </a>
        </div>
        <div id={CONTENT_END_ID} aria-hidden="true" />
      </div>
    </div>
  );
}
