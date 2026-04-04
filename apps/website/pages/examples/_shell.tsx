const EXAMPLES = [
  {
    href: "/examples/counter",
    title: "Counter",
    primitives: "state() + compute()",
    color: "#38bdf8",
  },
  {
    href: "/examples/todo",
    title: "Todo List",
    primitives: "store() + For + Show",
    color: "#a78bfa",
  },
  { href: "/examples/form", title: "Form Validation", primitives: "form()", color: "#34d399" },
  {
    href: "/examples/search",
    title: "Live Search",
    primitives: "query() + debounce",
    color: "#fbbf24",
  },
  {
    href: "/examples/control-flow",
    title: "Control Flow",
    primitives: "Show + For + Switch",
    color: "#f472b6",
  },
  {
    href: "/examples/fine-grained",
    title: "Fine-Grained Reactivity",
    primitives: "state() + compute()",
    color: "#fb923c",
  },
  {
    href: "/examples/independent-signals",
    title: "Independent Signals",
    primitives: "state() + compute()",
    color: "#2dd4bf",
  },
  {
    href: "/examples/peek",
    title: "peek()",
    primitives: "state.peek() + compute.peek()",
    color: "#fbbf24",
  },
];

interface ExampleShellProps {
  currentHref: string;
  children: Node;
}

export function ExampleShell({ currentHref, children }: ExampleShellProps) {
  return (
    <div style={{ display: "flex", minHeight: "calc(100vh - 4rem)" }}>
      {/* Sidebar */}
      <aside
        style={{
          width: "14rem",
          flexShrink: 0,
          borderRight: "1px solid #1e293b",
          padding: "1.5rem 0",
          position: "sticky",
          top: "4rem",
          height: "calc(100vh - 4rem)",
          overflowY: "auto",
          background: "#020617",
        }}
      >
        <div style={{ padding: "0 1rem 1rem" }}>
          <a
            href="/examples"
            style={{
              fontSize: "0.75rem",
              color: "#64748b",
              textDecoration: "none",
              display: "flex",
              alignItems: "center",
              gap: "0.25rem",
            }}
          >
            &#8592; All Examples
          </a>
        </div>
        <nav
          style={{ display: "flex", flexDirection: "column", gap: "0.125rem", padding: "0 0.5rem" }}
        >
          {EXAMPLES.map((ex) => {
            const isActive = currentHref === ex.href;
            return (
              <a
                href={ex.href}
                style={{
                  display: "block",
                  padding: "0.5rem 0.625rem",
                  borderRadius: "0.5rem",
                  textDecoration: "none",
                  background: isActive ? `${ex.color}15` : "transparent",
                  borderLeft: isActive ? `2px solid ${ex.color}` : "2px solid transparent",
                }}
              >
                <div
                  style={{
                    fontSize: "0.8125rem",
                    fontWeight: isActive ? 600 : 400,
                    color: isActive ? "#f1f5f9" : "#94a3b8",
                  }}
                >
                  {ex.title}
                </div>
                <div
                  style={{
                    fontSize: "0.6875rem",
                    color: isActive ? ex.color : "#475569",
                    marginTop: "0.125rem",
                    fontFamily: "monospace",
                  }}
                >
                  {ex.primitives}
                </div>
              </a>
            );
          })}
        </nav>
      </aside>

      {/* Main content */}
      <div style={{ flex: 1, overflowY: "auto", minWidth: 0 }}>{children}</div>
    </div>
  );
}
