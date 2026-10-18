import { compute, state, type LayoutProps } from "@fast/core";

import "./global.css";
import { themeStore } from "./theme";

// Wraps every page's title: "Blog" shows as "Blog | Fast". The home page sets none, so it
// shows the fast.config.ts fallback, "Fast", unwrapped.
export const titleTemplate = "%s | Fast";

// ---------------------------------------------------------------------------
// Navigation & search data
// ---------------------------------------------------------------------------

const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/docs", label: "Docs" },
  { href: "/examples", label: "Examples" },
  { href: "/blog", label: "Blog" },
  { href: "/compare", label: "Compare" },
];

const SEARCH_ITEMS = [
  { title: "Home", href: "/", section: "Pages", keywords: "home landing overview" },
  { title: "Documentation", href: "/docs", section: "Pages", keywords: "docs guide reference api" },
  {
    title: "Examples",
    href: "/examples",
    section: "Pages",
    keywords: "examples demos interactive",
  },
  {
    title: "Comparison",
    href: "/compare",
    section: "Pages",
    keywords: "react next compare versus",
  },

  { title: "Blog", href: "/blog", section: "Pages", keywords: "blog posts updates news" },

  {
    title: "state()",
    href: "/docs#state",
    section: "Primitives",
    keywords: "state reactive value signal",
  },
  {
    title: "store()",
    href: "/docs#store",
    section: "Primitives",
    keywords: "store object proxy property",
  },
  {
    title: "compute()",
    href: "/docs#compute",
    section: "Primitives",
    keywords: "compute derived memo lazy",
  },
  {
    title: "query()",
    href: "/docs#query",
    section: "Primitives",
    keywords: "query async fetch data loading",
  },
  {
    title: "form()",
    href: "/docs#form",
    section: "Primitives",
    keywords: "form validation input field",
  },

  {
    title: "<Show>",
    href: "/docs#show",
    section: "Components",
    keywords: "show conditional if else",
  },
  {
    title: "<For>",
    href: "/docs#for",
    section: "Components",
    keywords: "for each list loop array",
  },
  {
    title: "<Switch> / <Match>",
    href: "/docs#switch",
    section: "Components",
    keywords: "switch match case",
  },
  {
    title: "<ErrorBoundary>",
    href: "/docs#error-boundary",
    section: "Components",
    keywords: "error boundary",
  },
  {
    title: "<Portal>",
    href: "/docs#portal",
    section: "Components",
    keywords: "portal modal tooltip",
  },
  {
    title: "<Dynamic>",
    href: "/docs#dynamic",
    section: "Components",
    keywords: "dynamic ppr partial",
  },

  {
    title: "Routing",
    href: "/docs#routing",
    section: "Topics",
    keywords: "router url navigate params",
  },
  {
    title: "Rendering Modes",
    href: "/docs#rendering-modes",
    section: "Topics",
    keywords: "ssr ssg isr ppr",
  },
  {
    title: "Events",
    href: "/docs#events",
    section: "Topics",
    keywords: "events onclick lifecycle",
  },
  {
    title: "Real-time",
    href: "/docs#realtime",
    section: "Topics",
    keywords: "live sse websocket channel",
  },
  {
    title: "Database",
    href: "/docs#database",
    section: "Topics",
    keywords: "database sqlite createDb migrations",
  },
  {
    title: "Authentication",
    href: "/docs#auth",
    section: "Topics",
    keywords: "auth login session",
  },

  {
    title: "Counter",
    href: "/examples/counter",
    section: "Examples",
    keywords: "counter state compute",
  },
  {
    title: "Todo List",
    href: "/examples/todo",
    section: "Examples",
    keywords: "todo store for show",
  },
  { title: "Form", href: "/examples/form", section: "Examples", keywords: "form validation" },
  {
    title: "Search",
    href: "/examples/search",
    section: "Examples",
    keywords: "search query debounce",
  },
  {
    title: "Control Flow",
    href: "/examples/control-flow",
    section: "Examples",
    keywords: "show for switch",
  },
];

// ---------------------------------------------------------------------------
// Root Layout
// ---------------------------------------------------------------------------

export default function RootLayout({ children }: LayoutProps) {
  const menuOpen = state(false);
  const searchOpen = state(false);
  const searchQuery = state("");
  const selectedIdx = state(0);

  const rootStyle = compute(() => ({
    minHeight: "100vh",
    background: themeStore.dark ? "#020617" : "#f8fafc",
    color: themeStore.dark ? "#e2e8f0" : "#0f172a",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
  }));

  const navBg = compute(() => (themeStore.dark ? "rgba(2,6,23,0.8)" : "rgba(248,250,252,0.9)"));
  const navLinkColor = compute(() => (themeStore.dark ? "#94a3b8" : "#475569"));
  const logoColor = compute(() => (themeStore.dark ? "#ffffff" : "#0f172a"));

  const filteredResults = compute(() => {
    const q = searchQuery.value.toLowerCase().trim();
    if (!q) return SEARCH_ITEMS.slice(0, 8);
    return SEARCH_ITEMS.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.keywords.includes(q) ||
        item.section.toLowerCase().includes(q),
    ).slice(0, 8);
  });

  // Style-based visibility (avoids Show which needs document in SSR)
  const mobileMenuStyle = compute(() => ({
    display: menuOpen.value ? "block" : "none",
    borderTop: "1px solid rgba(30,41,59,0.5)",
    padding: "0.5rem 1rem 1rem",
  }));

  const searchOverlayStyle = compute(() => ({
    display: searchOpen.value ? "flex" : "none",
    position: "fixed" as const,
    inset: "0",
    zIndex: 100,
    justifyContent: "center",
    paddingTop: "15vh",
    background: "rgba(2,6,23,0.7)",
    backdropFilter: "blur(4px)",
  }));

  // Extract multi-statement handlers into named functions so the compiler
  // does not produce IIFE-wrapped JSX that breaks Bun's browser transpiler.
  function toggleDark() {
    themeStore.dark = !themeStore.dark;
  }

  function openSearch() {
    searchOpen.value = true;
    searchQuery.value = "";
    selectedIdx.value = 0;
    // Focus after the next frame: the overlay is display:none until the style update lands.
    requestAnimationFrame(() => {
      const el = document.querySelector("[data-search-input]") as HTMLInputElement | null;
      if (el) {
        el.value = "";
        el.focus();
      }
    });
  }

  function toggleMenu() {
    menuOpen.value = !menuOpen.value;
  }

  function closeMenu() {
    menuOpen.value = false;
  }

  function closeSearch() {
    searchOpen.value = false;
  }

  function stopProp(e: Event) {
    e.stopPropagation();
  }

  function handleSearchInput(e: InputEvent) {
    searchQuery.value = (e.target as HTMLInputElement).value;
    selectedIdx.value = 0;
  }

  function handleSearchResultClick() {
    searchOpen.value = false;
  }

  function handleKeyboard() {
    document.addEventListener("keydown", (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (searchOpen.value) closeSearch();
        else openSearch();
        return;
      }
      if (!searchOpen.value) return;
      if (e.key === "Escape") {
        searchOpen.value = false;
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        selectedIdx.value = Math.min(selectedIdx.value + 1, filteredResults.value.length - 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        selectedIdx.value = Math.max(selectedIdx.value - 1, 0);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const results = filteredResults.value;
        if (results[selectedIdx.value]) {
          window.location.href = results[selectedIdx.value].href;
          searchOpen.value = false;
        }
      }
    });
  }

  return (
    <div style={rootStyle.value}>
      {/* ---- Navbar ---- */}
      <nav
        class="sticky top-0 z-50 border-b border-slate-800/50 backdrop-blur-xl"
        style={{ background: navBg.value }}
      >
        <div class="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          {/* Logo */}
          <a
            href="/"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              fontWeight: 700,
              color: logoColor.value,
              textDecoration: "none",
              fontSize: "1.125rem",
            }}
          >
            <span style={{ fontSize: "1.5rem", color: "#38bdf8" }}>&#9889;</span>
            <span style={{ letterSpacing: "-0.025em" }}>Fast</span>
          </a>

          {/* Desktop links */}
          <div class="hidden md:flex items-center gap-1">
            {NAV_LINKS.map((link) => (
              <a
                href={link.href}
                data-active="active"
                match={link.href === "/" ? "exact" : undefined}
                style={{
                  textDecoration: "none",
                  padding: "0.5rem 0.75rem",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                  fontWeight: 500,
                  color: navLinkColor.value,
                  transition: "color 0.15s",
                }}
              >
                {link.label}
              </a>
            ))}
          </div>

          {/* Right side */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            {/* Dark mode toggle */}
            <button
              type="button"
              onClick={toggleDark}
              style={{
                padding: "0.375rem 0.625rem",
                borderRadius: "0.5rem",
                border: "1px solid rgba(51,65,85,0.5)",
                background: "transparent",
                color: navLinkColor.value,
                fontSize: "0.75rem",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              {themeStore.dark ? "Light" : "Dark"}
            </button>

            {/* Search button */}
            <button
              type="button"
              onClick={openSearch}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.375rem 0.75rem",
                borderRadius: "0.5rem",
                border: themeStore.dark ? "1px solid rgba(51,65,85,0.5)" : "1px solid #cbd5e1",
                background: themeStore.dark ? "rgba(15,23,42,0.6)" : "#ffffff",
                fontSize: "0.875rem",
                color: themeStore.dark ? "#94a3b8" : "#475569",
                cursor: "pointer",
                transition: "border-color 0.15s",
              }}
            >
              <svg
                style={{ width: "1rem", height: "1rem" }}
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
              <span>Search</span>
              <kbd
                style={{
                  padding: "0.125rem 0.375rem",
                  borderRadius: "0.25rem",
                  border: themeStore.dark ? "1px solid #334155" : "1px solid #e2e8f0",
                  background: themeStore.dark ? "#1e293b" : "#f1f5f9",
                  fontFamily: "monospace",
                  fontSize: "10px",
                  color: themeStore.dark ? "#94a3b8" : "#475569",
                }}
              >
                &#8984;K
              </kbd>
            </button>

            {/* Mobile toggle */}
            <button
              type="button"
              onClick={toggleMenu}
              class="md:hidden"
              style={{
                padding: "0.5rem",
                borderRadius: "0.5rem",
                color: "#94a3b8",
                background: "none",
                border: "none",
                cursor: "pointer",
              }}
            >
              <svg
                style={{ width: "1.25rem", height: "1.25rem" }}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                stroke-width="2"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile nav (style-toggled) */}
        <div style={mobileMenuStyle.value}>
          {NAV_LINKS.map((link) => (
            <a
              href={link.href}
              onClick={closeMenu}
              style={{
                display: "block",
                padding: "0.625rem 0.75rem",
                borderRadius: "0.5rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                color: "#94a3b8",
                textDecoration: "none",
              }}
            >
              {link.label}
            </a>
          ))}
        </div>
      </nav>

      {/* ---- Search Modal (style-toggled) ---- */}
      <div data-testid="search-overlay" style={searchOverlayStyle.value} onClick={closeSearch}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Search"
          style={{
            height: "fit-content",
            width: "100%",
            maxWidth: "36rem",
            margin: "0 1rem",
            borderRadius: "0.75rem",
            border: "1px solid rgba(51,65,85,0.5)",
            background: "#0f172a",
            boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
          }}
          onClick={stopProp}
        >
          {/* Search input */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              borderBottom: "1px solid #1e293b",
              padding: "0 1rem",
            }}
          >
            <svg
              style={{ width: "1.25rem", height: "1.25rem", flexShrink: 0, color: "#64748b" }}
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
              data-search-input
              type="text"
              placeholder="Search docs, primitives, examples..."
              style={{
                width: "100%",
                background: "transparent",
                padding: "1rem 0",
                fontSize: "0.875rem",
                color: "#e2e8f0",
                outline: "none",
                border: "none",
              }}
              onInput={handleSearchInput}
            />
            <kbd
              style={{
                flexShrink: 0,
                padding: "0.125rem 0.375rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "#1e293b",
                fontFamily: "monospace",
                fontSize: "10px",
                color: "#64748b",
              }}
            >
              Esc
            </kbd>
          </div>

          {/* Results */}
          <div style={{ maxHeight: "20rem", overflowY: "auto", padding: "0.5rem" }}>
            {filteredResults.value.map((item, i: number) => (
              <a
                href={item.href}
                aria-selected={i === selectedIdx.value ? "true" : "false"}
                onClick={handleSearchResultClick}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0.625rem 0.75rem",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                  textDecoration: "none",
                  color: i === selectedIdx.value ? "#7dd3fc" : "#94a3b8",
                  background: i === selectedIdx.value ? "rgba(56,189,248,0.08)" : "transparent",
                }}
              >
                <span style={{ fontWeight: 500 }}>{item.title}</span>
                <span style={{ fontSize: "0.75rem", color: "#475569" }}>{item.section}</span>
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* ---- Global keyboard handler ---- */}
      <div style={{ display: "none" }} onMount={handleKeyboard} />

      {/* ---- Page content ---- */}
      <main>{children}</main>

      {/* ---- Footer ---- */}
      <footer style={{ borderTop: "1px solid rgba(30,41,59,0.5)", background: "#020617" }}>
        <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8" style={{ padding: "4rem 1rem" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(8rem, 1fr))",
              gap: "2rem",
            }}
          >
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  fontSize: "1.125rem",
                  fontWeight: 700,
                  color: "white",
                }}
              >
                <span style={{ color: "#38bdf8" }}>&#9889;</span> Fast
              </div>
              <p
                style={{
                  marginTop: "0.75rem",
                  fontSize: "0.875rem",
                  lineHeight: 1.6,
                  color: "#64748b",
                }}
              >
                Fine-grained reactivity for the modern web. Full-stack, Bun-first.
              </p>
            </div>
            <div>
              <h4 style={{ fontSize: "0.875rem", fontWeight: 600, color: "#cbd5e1", margin: 0 }}>
                Resources
              </h4>
              <div
                style={{
                  marginTop: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                <a
                  href="/docs"
                  style={{ fontSize: "0.875rem", color: "#64748b", textDecoration: "none" }}
                >
                  Documentation
                </a>
                <a
                  href="/examples"
                  style={{ fontSize: "0.875rem", color: "#64748b", textDecoration: "none" }}
                >
                  Examples
                </a>
                <a
                  href="/compare"
                  style={{ fontSize: "0.875rem", color: "#64748b", textDecoration: "none" }}
                >
                  Comparison
                </a>
              </div>
            </div>
            <div>
              <h4 style={{ fontSize: "0.875rem", fontWeight: 600, color: "#cbd5e1", margin: 0 }}>
                Community
              </h4>
              <div
                style={{
                  marginTop: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>GitHub</span>
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>Discord</span>
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>Twitter</span>
              </div>
            </div>
            <div>
              <h4 style={{ fontSize: "0.875rem", fontWeight: 600, color: "#cbd5e1", margin: 0 }}>
                More
              </h4>
              <div
                style={{
                  marginTop: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                <a
                  href="/blog"
                  style={{ fontSize: "0.875rem", color: "#64748b", textDecoration: "none" }}
                >
                  Blog
                </a>
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>Changelog</span>
                <span style={{ fontSize: "0.875rem", color: "#64748b" }}>MIT License</span>
              </div>
            </div>
          </div>
          <div
            style={{
              marginTop: "3rem",
              borderTop: "1px solid rgba(30,41,59,0.5)",
              paddingTop: "2rem",
              textAlign: "center",
              fontSize: "0.875rem",
              color: "#475569",
            }}
          >
            Built with Fast. Powered by Bun.
          </div>
        </div>
      </footer>
    </div>
  );
}
