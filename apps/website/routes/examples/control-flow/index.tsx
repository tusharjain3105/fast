import { state, store } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOLID_CONTROL_FLOW = `// SolidStart ships the exact same control-flow elements.
// The only syntactic difference is how you read signals.

// Show — identical API
<Show when={isLoggedIn()} fallback={<LoginButton />}>
  <UserMenu />
</Show>

// For — identical API
<For each={items()}>
  {(item) => <Card item={item} />}
</For>

// Switch / Match — identical API
<Switch>
  <Match when={status() === "loading"}>
    <Spinner />
  </Match>
  <Match when={status() === "success"}>
    <SuccessIcon />
  </Match>
  <Match when={status() === "error"}>
    <ErrorMessage />
  </Match>
</Switch>

// The key difference: read signals by calling them — isLoggedIn()
// Fast reads them via .value — isLoggedIn.value`;

const REACT_CONTROL_FLOW = `// React uses plain JS expressions — no special
// control-flow components needed.

// Show equivalent — ternary or &&
{isLoggedIn ? <UserMenu /> : <LoginButton />}

// For equivalent — Array.map()
{items.map((item) => (
  <Card key={item.id} item={item} />
))}

// Switch equivalent — early return pattern
function StatusIcon({ status }) {
  if (status === "loading") return <Spinner />;
  if (status === "success") return <SuccessIcon />;
  if (status === "error") return <ErrorMessage />;
  return null;
}

// Caveat: React re-renders the entire component on
// every state change. Fast & Solid only update the
// specific DOM nodes that depend on changed signals.`;

const SOURCE_SPECIAL = `// Show — Conditional Rendering
<Show when={isLoggedIn.value} fallback={<LoginButton />}>
  <UserMenu />
</Show>

// For — List Rendering
<For each={items} key="id">
  {(item) => <Card item={item} />}
</For>

// Switch / Match — Multi-branch
<Switch>
  <Match when={status === "loading"}>
    <Spinner />
  </Match>
  <Match when={status === "success"}>
    <SuccessIcon />
  </Match>
  <Match when={status === "error"}>
    <ErrorMessage />
  </Match>
</Switch>`;

const SOURCE_PLAIN = `// Ternary — Conditional Rendering
{isLoggedIn.value
  ? <UserMenu />
  : <LoginButton />}

// && — Show when truthy
{isLoggedIn.value && <UserMenu />}

// Array.map — List Rendering
{items.map((item) => (
  <Card item={item} />
))}

// Chained ternary — Multi-branch
{status === "loading"
  ? <Spinner />
  : status === "success"
    ? <SuccessIcon />
    : status === "error"
      ? <ErrorMessage />
      : null}`;

export const title = "Control flow example";

export default function ControlFlowExample() {
  // Show demo
  const visible = state(true);

  // For demo
  const items = store([
    { id: 1, text: "First item", color: "#38bdf8" },
    { id: 2, text: "Second item", color: "#a78bfa" },
    { id: 3, text: "Third item", color: "#34d399" },
  ]);
  let nextItemId = 4;

  // Switch demo
  const status = state("idle");

  // Plain JS demos
  const showBanner = state(true);
  const theme = state("light");
  const tags = store(["Fast", "Reactive", "No VDOM"]);

  return (
    <ExampleShell currentHref="/examples/control-flow">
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
            Control Flow
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Conditional rendering, dynamic lists, and multi-branch logic — with special elements or
            plain JS.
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
          {/* Demos */}
          <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
            {/* Show demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#38bdf8",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  &lt;Show&gt;
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    visible.value = !visible.value;
                  }}
                  style={{
                    padding: "0.375rem 0.75rem",
                    borderRadius: "0.375rem",
                    border: "1px solid #334155",
                    background: "#1e293b",
                    color: "#e2e8f0",
                    fontSize: "0.8125rem",
                    cursor: "pointer",
                  }}
                >
                  Toggle
                </button>
              </div>
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  minHeight: "3rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {visible.value ? (
                  <span style={{ color: "#34d399", fontWeight: 500 }}>Content is visible</span>
                ) : (
                  <span style={{ color: "#64748b", fontStyle: "italic" }}>
                    Fallback: content is hidden
                  </span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                when={visible.value ? "true" : "false"} &mdash; mounts/unmounts children without
                touching siblings.
              </p>
            </div>

            {/* For demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#a78bfa",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  &lt;For&gt;
                </h3>
                <div style={{ display: "flex", gap: "0.375rem" }}>
                  <button
                    type="button"
                    onClick={() => {
                      const colors = ["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#f472b6"];
                      items.push({
                        id: nextItemId++,
                        text: `Item ${nextItemId - 1}`,
                        color: colors[Math.floor(Math.random() * colors.length)],
                      });
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: "none",
                      background: "#38bdf8",
                      color: "#020617",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                      fontWeight: 600,
                    }}
                  >
                    + Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (items.length > 0) items.pop();
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: "1px solid #334155",
                      background: "#1e293b",
                      color: "#e2e8f0",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                    }}
                  >
                    Remove Last
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                {items.length > 0 ? (
                  items.map((item) => (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        padding: "0.5rem 0.75rem",
                        borderRadius: "0.375rem",
                        background: "#020617",
                      }}
                    >
                      <div
                        style={{
                          width: "0.625rem",
                          height: "0.625rem",
                          borderRadius: "50%",
                          background: item.color,
                        }}
                      ></div>
                      <span style={{ fontSize: "0.875rem", color: "#e2e8f0" }}>{item.text}</span>
                      <span
                        style={{
                          marginLeft: "auto",
                          fontSize: "0.6875rem",
                          color: "#475569",
                          fontFamily: "monospace",
                        }}
                      >
                        id:{item.id}
                      </span>
                    </div>
                  ))
                ) : (
                  <div
                    style={{
                      padding: "1rem",
                      textAlign: "center",
                      color: "#475569",
                      fontSize: "0.875rem",
                    }}
                  >
                    No items
                  </div>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                {items.length} items &mdash; only the changed DOM nodes are added/removed.
              </p>
            </div>

            {/* Switch demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#fbbf24",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  &lt;Switch&gt; / &lt;Match&gt;
                </h3>
              </div>
              <div style={{ display: "flex", gap: "0.375rem", marginBottom: "1rem" }}>
                {["idle", "loading", "success", "error"].map((s) => (
                  <button
                    type="button"
                    onClick={() => {
                      status.value = s;
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: status.value === s ? "none" : "1px solid #334155",
                      background:
                        status.value === s
                          ? s === "idle"
                            ? "#475569"
                            : s === "loading"
                              ? "#fbbf24"
                              : s === "success"
                                ? "#34d399"
                                : "#ef4444"
                          : "#1e293b",
                      color: status.value === s ? "#020617" : "#94a3b8",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                      fontWeight: status.value === s ? 600 : 400,
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  textAlign: "center",
                }}
              >
                {status.value === "idle" && (
                  <span style={{ color: "#94a3b8" }}>Waiting for action...</span>
                )}
                {status.value === "loading" && (
                  <span style={{ color: "#fbbf24" }}>Loading data...</span>
                )}
                {status.value === "success" && (
                  <span style={{ color: "#34d399" }}>Data loaded successfully!</span>
                )}
                {status.value === "error" && (
                  <span style={{ color: "#ef4444" }}>Something went wrong.</span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                Current: {status} &mdash; only the matched branch renders.
              </p>
            </div>

            {/* Plain JS: Ternary demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#f472b6",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  {"{cond ? <A/> : <B/>}"}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    showBanner.value = !showBanner.value;
                  }}
                  style={{
                    padding: "0.375rem 0.75rem",
                    borderRadius: "0.375rem",
                    border: "1px solid #334155",
                    background: "#1e293b",
                    color: "#e2e8f0",
                    fontSize: "0.8125rem",
                    cursor: "pointer",
                  }}
                >
                  Toggle
                </button>
              </div>
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  minHeight: "3rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {showBanner.value ? (
                  <span style={{ color: "#f472b6", fontWeight: 500 }}>Banner is visible</span>
                ) : (
                  <span style={{ color: "#64748b", fontStyle: "italic" }}>Banner is hidden</span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                Plain ternary — no special element needed. The compiler turns this into a reactive
                conditional().
              </p>
            </div>

            {/* Plain JS: && demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#fb923c",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  {"{cond && <El/>}"}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    showBanner.value = !showBanner.value;
                  }}
                  style={{
                    padding: "0.375rem 0.75rem",
                    borderRadius: "0.375rem",
                    border: "1px solid #334155",
                    background: "#1e293b",
                    color: "#e2e8f0",
                    fontSize: "0.8125rem",
                    cursor: "pointer",
                  }}
                >
                  Toggle
                </button>
              </div>
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  minHeight: "3rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {showBanner.value && (
                  <span style={{ color: "#fb923c", fontWeight: 500 }}>
                    Notification: You have new messages!
                  </span>
                )}
                {!showBanner.value && (
                  <span style={{ color: "#64748b", fontStyle: "italic" }}>No notifications</span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                Logical AND — renders the element only when condition is truthy. No fallback branch.
              </p>
            </div>

            {/* Plain JS: .map() demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#2dd4bf",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  {"{arr.map(fn)}"}
                </h3>
                <div style={{ display: "flex", gap: "0.375rem" }}>
                  <button
                    type="button"
                    onClick={() => {
                      const names = ["Signals", "SSR", "Bun", "JSX", "Proxy"];
                      tags.push(names[Math.floor(Math.random() * names.length)]);
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: "none",
                      background: "#2dd4bf",
                      color: "#020617",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                      fontWeight: 600,
                    }}
                  >
                    + Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (tags.length > 0) tags.pop();
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: "1px solid #334155",
                      background: "#1e293b",
                      color: "#e2e8f0",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                    }}
                  >
                    Remove
                  </button>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  minHeight: "3rem",
                }}
              >
                {tags.length > 0 ? (
                  tags.map((tag: string, _i: number) => (
                    <span
                      style={{
                        padding: "0.25rem 0.75rem",
                        borderRadius: "9999px",
                        background: "#134e4a",
                        color: "#2dd4bf",
                        fontSize: "0.8125rem",
                        fontWeight: 500,
                      }}
                    >
                      {tag}
                    </span>
                  ))
                ) : (
                  <span
                    style={{
                      color: "#475569",
                      fontSize: "0.875rem",
                      width: "100%",
                      textAlign: "center",
                    }}
                  >
                    No tags
                  </span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                Plain .map() — works just like React. The compiler makes it reactive automatically.
              </p>
            </div>

            {/* Plain JS: chained ternary demo */}
            <div
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "1rem",
                }}
              >
                <h3
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: 600,
                    color: "#c084fc",
                    margin: 0,
                    fontFamily: "monospace",
                  }}
                >
                  {"Chained ternary"}
                </h3>
              </div>
              <div style={{ display: "flex", gap: "0.375rem", marginBottom: "1rem" }}>
                {["light", "dark", "system"].map((t) => (
                  <button
                    type="button"
                    onClick={() => {
                      theme.value = t;
                    }}
                    style={{
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      border: theme.value === t ? "none" : "1px solid #334155",
                      background:
                        theme.value === t
                          ? t === "light"
                            ? "#fef3c7"
                            : t === "dark"
                              ? "#475569"
                              : "#a78bfa"
                          : "#1e293b",
                      color:
                        theme.value === t ? (t === "light" ? "#78350f" : "#f1f5f9") : "#94a3b8",
                      fontSize: "0.8125rem",
                      cursor: "pointer",
                      fontWeight: theme.value === t ? 600 : 400,
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div
                style={{
                  padding: "1rem",
                  borderRadius: "0.5rem",
                  background: "#020617",
                  textAlign: "center",
                }}
              >
                {theme.value === "light" ? (
                  <span style={{ color: "#fbbf24" }}>Light mode active</span>
                ) : theme.value === "dark" ? (
                  <span style={{ color: "#94a3b8" }}>Dark mode active</span>
                ) : (
                  <span style={{ color: "#c084fc" }}>Following system preference</span>
                )}
              </div>
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "#475569",
                  marginTop: "0.5rem",
                  marginBottom: 0,
                }}
              >
                Chained ternary — the plain JS equivalent of {"<Switch>/<Match>"}. Works for 2-3
                branches.
              </p>
            </div>
          </div>

          {/* Source */}
          <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
            {/* Special elements source */}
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
                    color: "#38bdf8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Special Elements
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  control-flow.tsx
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
                {SOURCE_SPECIAL}
              </pre>
            </div>

            {/* Plain JS source */}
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
                    color: "#f472b6",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Plain JS Conditionals
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  plain-js.tsx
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
                {SOURCE_PLAIN}
              </pre>
            </div>

            {/* SolidStart comparison */}
            <div style={{ marginTop: "0.5rem" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: "0.75rem",
                  marginBottom: "0.75rem",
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
                  React uses plain JS; Solid and Fast ship dedicated components
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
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
                      React
                    </span>
                    <span
                      style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}
                    >
                      control-flow.tsx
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
                    {REACT_CONTROL_FLOW}
                  </pre>
                </div>

                {/* SolidStart panel */}
                <div
                  style={{
                    borderRadius: "0.75rem",
                    background: "#0f172a",
                    border: "1px solid rgba(56,189,248,0.15)",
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
                        color: "#94a3b8",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                      }}
                    >
                      SolidStart
                    </span>
                    <span
                      style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}
                    >
                      control-flow.tsx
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
                    {SOLID_CONTROL_FLOW}
                  </pre>
                </div>
              </div>

              <div
                style={{
                  marginTop: "0.75rem",
                  padding: "1rem 1.25rem",
                  borderRadius: "0.75rem",
                  background: "#0f172a",
                  border: "1px solid #1e293b",
                  fontSize: "0.8125rem",
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr 1fr",
                  gap: "1rem",
                }}
              >
                <div>
                  <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                    Conditional
                  </div>
                  <code style={{ color: "#61dafb" }}>
                    React: {"{"} cond ? A : B {"}"}
                  </code>
                  <br />
                  <code style={{ color: "#94a3b8" }}>{"Solid: <Show when={cond()}>"}</code>
                  <br />
                  <code style={{ color: "#38bdf8" }}>{"Fast: <Show when={cond.value}>"}</code>
                </div>
                <div>
                  <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                    List rendering
                  </div>
                  <code style={{ color: "#61dafb" }}>React: arr.map(i ={">"} ...)</code>
                  <br />
                  <code style={{ color: "#94a3b8" }}>{"Solid: <For each={arr()}>"}</code>
                  <br />
                  <code style={{ color: "#38bdf8" }}>{"Fast: <For each={arr} key>"}</code>
                </div>
                <div>
                  <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                    Re-render scope
                  </div>
                  <code style={{ color: "#61dafb" }}>React: full component</code>
                  <br />
                  <code style={{ color: "#94a3b8" }}>Solid: subtree only</code>
                  <br />
                  <code style={{ color: "#38bdf8" }}>Fast: subtree only</code>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
