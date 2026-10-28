import { compute, state } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOLID_CODE = `import { createSignal, createResource, Show, For } from "solid-js";

function SearchPage() {
  const [searchTerm, setSearchTerm] = createSignal("");

  // createResource auto-refetches when searchTerm() changes
  const [results] = createResource(searchTerm, async (q) => {
    if (!q) return [];
    return fetch(\`/api/search?q=\${q}\`)
      .then(r => r.json());
  });

  return (
    <div>
      <input
        onInput={(e) => setSearchTerm(e.target.value)}
        placeholder="Search..."
      />

      <Show when={results.loading}>
        <Spinner />
      </Show>

      <Show when={!results.loading && results()?.length > 0}>
        <For each={results()}>
          {(item) => <ResultCard item={item} />}
        </For>
      </Show>

      <Show when={results.error}>
        <p>Error: {results.error?.message}</p>
      </Show>
    </div>
  );
}`;

const REACT_CODE = `import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebounce } from "use-debounce";

function SearchPage() {
  const [term, setTerm] = useState("");
  const [debounced] = useDebounce(term, 300);

  const { data, isLoading, error } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () =>
      fetch(\`/api/search?q=\${debounced}\`).then(r => r.json()),
    enabled: !!debounced,
  });

  return (
    <div>
      <input
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="Search..."
      />

      {isLoading && <Spinner />}

      {data?.map((item) => (
        <ResultCard key={item.id} item={item} />
      ))}

      {error && <p>Error: {error.message}</p>}
    </div>
  );
}`;

const SOURCE_CODE = `import { query, state } from "fast";

function SearchPage() {
  const searchTerm = state("");

  // query() auto-refetches when searchTerm changes
  const results = query(() => {
    const q = searchTerm.value;
    if (!q) return [];
    return fetch(\`/api/search?q=\${q}\`)
      .then(r => r.json());
  });

  return (
    <div>
      <input
        onDebouncedChange={(v) => {
          searchTerm.value = v;
        }}
        placeholder="Search..."
      />

      <Show when={results.loading}>
        <Spinner />
      </Show>

      <Show when={results.state === "success"}>
        <For each={results.data} key="id">
          {(item) => <ResultCard item={item} />}
        </For>
      </Show>

      <Show when={results.state === "error"}>
        <p>Error: {results.error?.message}</p>
      </Show>
    </div>
  );
}`;

// Mock data for search demo
const MOCK_DATA = [
  {
    id: 1,
    title: "state() — Reactive Values",
    category: "Primitives",
    desc: "Track a single value with automatic subscriber notification.",
  },
  {
    id: 2,
    title: "store() — Reactive Objects",
    category: "Primitives",
    desc: "Property-level tracking via Proxy for deep objects and arrays.",
  },
  {
    id: 3,
    title: "compute() — Derived State",
    category: "Primitives",
    desc: "Lazy, memoized derived values that auto-track dependencies.",
  },
  {
    id: 4,
    title: "query() — Async Data",
    category: "Primitives",
    desc: "Manages loading, error, and data state for async operations.",
  },
  {
    id: 5,
    title: "form() — Form State",
    category: "Primitives",
    desc: "Reactive form state with validation and dirty/touched tracking.",
  },
  {
    id: 6,
    title: "File-based Routing",
    category: "Routing",
    desc: "Drop files into routes/ and each one becomes a route.",
  },
  {
    id: 7,
    title: "SSR — Server-Side Rendering",
    category: "Rendering",
    desc: "Full page rendered on every request with access to cookies and session.",
  },
  {
    id: 8,
    title: "PPR — Partial Pre-rendering",
    category: "Rendering",
    desc: "Static shell from CDN with dynamic holes filled at request time.",
  },
  {
    id: 9,
    title: "live() — Server-Sent Events",
    category: "Real-time",
    desc: "One-directional server-to-client streaming for dashboards and feeds.",
  },
  {
    id: 10,
    title: "channel() — WebSocket",
    category: "Real-time",
    desc: "Typed bidirectional messaging for chat and collaborative features.",
  },
];

export const title = "Search example";

export default function SearchExample() {
  const searchTerm = state("");
  const loading = state(false);
  const queryState = state("idle");

  const results = compute(() => {
    const q = searchTerm.value.toLowerCase().trim();
    if (!q) return [];
    return MOCK_DATA.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q),
    );
  });

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  return (
    <ExampleShell currentHref="/examples/search">
      <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "3rem 1.5rem" }}>
        <div style={{ marginBottom: "2rem" }}>
          <h1
            style={{
              fontSize: "2rem",
              fontWeight: 700,
              color: "#f1f5f9",
              margin: "0.75rem 0 0.5rem",
              letterSpacing: "-0.025em",
            }}
          >
            Live Search
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Demonstrates <code style={{ color: "#38bdf8" }}>query()</code> pattern with debounced
            input and loading states.
          </p>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1.5rem",
            alignItems: "start",
          }}
        >
          {/* Demo */}
          <div
            style={{
              padding: "2rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
            }}
          >
            <h3
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#64748b",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                marginTop: 0,
                marginBottom: "1rem",
              }}
            >
              Live Demo
            </h3>

            {/* Search input */}
            <div style={{ position: "relative", marginBottom: "1rem" }}>
              <svg
                style={{
                  position: "absolute",
                  left: "0.75rem",
                  top: "50%",
                  transform: "translateY(-50%)",
                  width: "1rem",
                  height: "1rem",
                  color: "#64748b",
                }}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                type="text"
                placeholder="Search primitives, routing, rendering..."
                style={{
                  width: "100%",
                  padding: "0.75rem 0.75rem 0.75rem 2.5rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #334155",
                  background: "#020617",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onInput={(e) => {
                  loading.value = true;
                  queryState.value = "loading";
                  if (debounceTimer) clearTimeout(debounceTimer);
                  debounceTimer = setTimeout(() => {
                    searchTerm.value = (e.target as HTMLInputElement).value;
                    loading.value = false;
                    queryState.value = searchTerm.value ? "success" : "idle";
                  }, 300);
                }}
              />
            </div>

            {/* State indicator */}
            <div
              style={{ display: "flex", gap: "0.75rem", marginBottom: "1rem", fontSize: "0.75rem" }}
            >
              <span
                style={{
                  padding: "0.25rem 0.5rem",
                  borderRadius: "9999px",
                  background: queryState.value === "idle" ? "#1e293b" : "transparent",
                  color: queryState.value === "idle" ? "#e2e8f0" : "#64748b",
                }}
              >
                idle
              </span>
              <span
                style={{
                  padding: "0.25rem 0.5rem",
                  borderRadius: "9999px",
                  background: queryState.value === "loading" ? "#fbbf2422" : "transparent",
                  color: queryState.value === "loading" ? "#fbbf24" : "#64748b",
                }}
              >
                loading
              </span>
              <span
                style={{
                  padding: "0.25rem 0.5rem",
                  borderRadius: "9999px",
                  background: queryState.value === "success" ? "#34d39922" : "transparent",
                  color: queryState.value === "success" ? "#34d399" : "#64748b",
                }}
              >
                success
              </span>
            </div>

            {/* Results */}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
              {loading.value ? (
                <div
                  style={{
                    padding: "2rem",
                    textAlign: "center",
                    color: "#64748b",
                    fontSize: "0.875rem",
                  }}
                >
                  Searching...
                </div>
              ) : results.value.length > 0 ? (
                results.value.map((item: (typeof MOCK_DATA)[0]) => (
                  <div
                    style={{ padding: "0.75rem", borderRadius: "0.5rem", background: "#020617" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "0.25rem",
                      }}
                    >
                      <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "#e2e8f0" }}>
                        {item.title}
                      </span>
                      <span
                        style={{
                          fontSize: "0.6875rem",
                          color: "#38bdf8",
                          padding: "0.125rem 0.5rem",
                          borderRadius: "9999px",
                          background: "rgba(56,189,248,0.1)",
                        }}
                      >
                        {item.category}
                      </span>
                    </div>
                    <p style={{ fontSize: "0.8125rem", color: "#94a3b8", margin: 0 }}>
                      {item.desc}
                    </p>
                  </div>
                ))
              ) : searchTerm.value ? (
                <div
                  style={{
                    padding: "2rem",
                    textAlign: "center",
                    color: "#64748b",
                    fontSize: "0.875rem",
                  }}
                >
                  No results for "{searchTerm}"
                </div>
              ) : (
                <div
                  style={{
                    padding: "2rem",
                    textAlign: "center",
                    color: "#475569",
                    fontSize: "0.875rem",
                  }}
                >
                  Type to search across 10 items
                </div>
              )}
            </div>

            <div style={{ marginTop: "1rem", fontSize: "0.75rem", color: "#475569" }}>
              {results.value.length} result(s) &middot; 300ms debounce
            </div>
          </div>

          {/* Source */}
          <div
            style={{
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "0.75rem 1rem",
                borderBottom: "1px solid #1e293b",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <span
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Source Code
              </span>
              <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                search.tsx
              </span>
            </div>
            <pre
              style={{
                margin: 0,
                padding: "1rem",
                fontSize: "0.8125rem",
                fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                color: "#94a3b8",
                lineHeight: 1.7,
                overflowX: "auto",
                whiteSpace: "pre",
              }}
            >
              {SOURCE_CODE}
            </pre>
          </div>
        </div>

        {/* ---- Fast vs SolidStart ---- */}
        <div style={{ marginTop: "2rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "0.75rem",
              marginBottom: "1rem",
            }}
          >
            <h2
              style={{
                fontSize: "1.25rem",
                fontWeight: 700,
                color: "#f1f5f9",
                margin: 0,
                letterSpacing: "-0.025em",
              }}
            >
              React / Solid / Fast
            </h2>
            <span style={{ fontSize: "0.8125rem", color: "#64748b" }}>
              TanStack Query vs createResource() vs query()
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1rem" }}>
            {/* React panel */}
            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#61dafb",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  React + TanStack Query
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  search.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {REACT_CODE}
              </pre>
            </div>

            {/* SolidStart panel */}
            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#94a3b8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  SolidStart
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  search.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {SOLID_CODE}
              </pre>
            </div>

            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid rgba(56,189,248,0.2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid rgba(56,189,248,0.15)",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#38bdf8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Fast
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  search.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {SOURCE_CODE}
              </pre>
            </div>
          </div>

          <div
            style={{
              marginTop: "1rem",
              padding: "1rem 1.25rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "1rem",
              fontSize: "0.8125rem",
            }}
          >
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Async primitive
              </div>
              <code style={{ color: "#61dafb" }}>
                React: useQuery({"{"} queryFn {"}"})
              </code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: createResource(source, fn)</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: query(fn)</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Read result
              </div>
              <code style={{ color: "#61dafb" }}>React: data — destructured</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: results() — accessor fn</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: results.data — property</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Debounce
              </div>
              <code style={{ color: "#61dafb" }}>React: useDebounce hook</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: manual setTimeout</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: onDebouncedChange</code>
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
