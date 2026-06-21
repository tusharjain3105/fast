import { compute, For, state, store } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOLID_CODE = `import { createSignal, createMemo, For } from "solid-js";
import { createStore, produce } from "solid-js/store";

function TodoApp() {
  const [todos, setTodos] = createStore([
    { id: 1, text: "Learn SolidStart", done: true },
    { id: 2, text: "Build something", done: false },
  ]);
  const [filter, setFilter] = createSignal("all");
  let nextId = 3;

  // Derived — plain function (createMemo would work too)
  const filtered = createMemo(() => {
    const f = filter();
    if (f === "active") return todos.filter(t => !t.done);
    if (f === "completed") return todos.filter(t => t.done);
    return [...todos];
  });

  const remaining = createMemo(
    () => todos.filter(t => !t.done).length
  );

  return (
    <div>
      <input onKeyDown={(e) => {
        if (e.key === "Enter" && e.target.value) {
          setTodos(todos.length, { id: nextId++, text: e.target.value, done: false });
          e.target.value = "";
        }
      }} />
      <For each={filtered()}>
        {(todo) => (
          <div>
            <input type="checkbox" checked={todo.done}
              onChange={() => setTodos(
                t => t.id === todo.id, "done", d => !d
              )} />
            <span>{todo.text}</span>
            <button onClick={() =>
              setTodos(t => t.filter(i => i.id !== todo.id))
            }>x</button>
          </div>
        )}
      </For>
      <p>{remaining()} items left</p>
    </div>
  );
}`;

const REACT_CODE = `import { useState } from "react";
import { create } from "zustand";

const useStore = create((set) => ({
  todos: [
    { id: 1, text: "Learn React", done: true },
    { id: 2, text: "Build something", done: false },
  ],
  nextId: 3,
  add: (text) => set((s) => ({
    todos: [...s.todos, { id: s.nextId, text, done: false }],
    nextId: s.nextId + 1,
  })),
  toggle: (id) => set((s) => ({
    todos: s.todos.map(
      (t) => t.id === id ? { ...t, done: !t.done } : t
    ),
  })),
  remove: (id) => set((s) => ({
    todos: s.todos.filter((t) => t.id !== id),
  })),
}));

function TodoApp() {
  const [filter, setFilter] = useState("all");
  const { todos, add, toggle, remove } = useStore();

  const filtered = todos.filter((t) =>
    filter === "all" ? true :
    filter === "active" ? !t.done : t.done
  );

  return (
    <div>
      <input onKeyDown={(e) => {
        if (e.key === "Enter" && e.target.value) {
          add(e.target.value);
          e.target.value = "";
        }
      }} />
      {filtered.map((todo) => (
        <div key={todo.id}>
          <input type="checkbox" checked={todo.done}
            onChange={() => toggle(todo.id)} />
          <span>{todo.text}</span>
          <button onClick={() => remove(todo.id)}>x</button>
        </div>
      ))}
      <p>{todos.filter(t => !t.done).length} items left</p>
    </div>
  );
}`;

const SOURCE_CODE = `import { state, store, compute } from "fast";

function TodoApp() {
  const todos = store([
    { id: 1, text: "Learn Fast", done: true },
    { id: 2, text: "Build something", done: false },
  ]);
  const filter = state("all"); // "all" | "active" | "completed"
  let nextId = 3;

  const filtered = compute(() => {
    const f = filter.value;
    if (f === "active") return todos.filter(t => !t.done);
    if (f === "completed") return todos.filter(t => t.done);
    return [...todos];
  });

  const remaining = compute(
    () => todos.filter(t => !t.done).length
  );

  function addTodo(text: string) {
    todos.push({ id: nextId++, text, done: false });
  }

  return (
    <div>
      <input onKeyDown={(e) => {
        if (e.key === "Enter" && e.target.value) {
          addTodo(e.target.value);
          e.target.value = "";
        }
      }} />
      <For each={filtered.value} key="id">
        {(todo) => (
          <div>
            <input type="checkbox" checked={todo.done}
              onChange={() => todo.done = !todo.done} />
            <span>{todo.text}</span>
            <button onClick={() => {
              const idx = todos.findIndex(t => t.id === todo.id);
              todos.splice(idx, 1);
            }}>x</button>
          </div>
        )}
      </For>
      <p>{remaining.value} items left</p>
    </div>
  );
}`;

export default function TodoExample() {
  const todos = store([
    { id: 1, text: "Learn Fast framework", done: true },
    { id: 2, text: "Build an interactive app", done: false },
    { id: 3, text: "Deploy to production", done: false },
  ]);
  const filter = state("all");
  const inputValue = state("");
  let nextId = 4;

  const filtered = compute(() => {
    const f = filter.value;
    if (f === "active") return todos.filter((t: { done: boolean }) => !t.done);
    if (f === "completed") return todos.filter((t: { done: boolean }) => t.done);
    return [...todos];
  });

  const remaining = compute(() => todos.filter((t: { done: boolean }) => !t.done).length);
  const total = compute(() => todos.length);

  return (
    <ExampleShell currentHref="/examples/todo">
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
            Todo List
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Demonstrates <code style={{ color: "#38bdf8" }}>store()</code> for reactive arrays and{" "}
            <code style={{ color: "#38bdf8" }}>compute()</code> for filtered views.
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

            {/* Input */}
            <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
              <input
                type="text"
                placeholder="Add a todo..."
                style={{
                  flex: 1,
                  padding: "0.625rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid #334155",
                  background: "#020617",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  outline: "none",
                }}
                onInput={(e) => {
                  inputValue.value = (e.target as HTMLInputElement).value;
                }}
                onKeyDown={(e) => {
                  if ((e as KeyboardEvent).key === "Enter" && inputValue.value.trim()) {
                    todos.push({ id: nextId++, text: inputValue.value.trim(), done: false });
                    inputValue.value = "";
                    (e.target as HTMLInputElement).value = "";
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  if (inputValue.value.trim()) {
                    todos.push({ id: nextId++, text: inputValue.value.trim(), done: false });
                    inputValue.value = "";
                  }
                }}
                style={{
                  padding: "0.625rem 1rem",
                  borderRadius: "0.5rem",
                  border: "none",
                  background: "#38bdf8",
                  color: "#020617",
                  fontWeight: 600,
                  fontSize: "0.875rem",
                  cursor: "pointer",
                }}
              >
                Add
              </button>
            </div>

            {/* Filter tabs */}
            <div
              style={{
                display: "flex",
                gap: "0.25rem",
                marginBottom: "1rem",
                padding: "0.25rem",
                borderRadius: "0.5rem",
                background: "#020617",
              }}
            >
              {["all", "active", "completed"].map((f) => (
                <button
                  type="button"
                  onClick={() => {
                    filter.value = f;
                  }}
                  style={{
                    flex: 1,
                    padding: "0.375rem",
                    borderRadius: "0.375rem",
                    border: "none",
                    fontSize: "0.8125rem",
                    fontWeight: 500,
                    cursor: "pointer",
                    background: filter.value === f ? "#1e293b" : "transparent",
                    color: filter.value === f ? "#e2e8f0" : "#64748b",
                  }}
                >
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>

            {/* Todo list */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.375rem",
                marginBottom: "1rem",
              }}
            >
              <For each={filtered.value}>
                {(todo: { id: number; text: string; done: boolean }) => (
                  <div
                    key={todo.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.625rem",
                      padding: "0.625rem 0.75rem",
                      borderRadius: "0.5rem",
                      background: "#020617",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={todo.done}
                      onChange={() => {
                        todo.done = !todo.done;
                      }}
                      style={{ cursor: "pointer", accentColor: "#38bdf8" }}
                    />
                    <span
                      style={{
                        flex: 1,
                        fontSize: "0.875rem",
                        color: todo.done ? "#475569" : "#e2e8f0",
                        textDecoration: todo.done ? "line-through" : "none",
                      }}
                    >
                      {todo.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const idx = todos.findIndex(
                          (t: { id: number; text: string; done: boolean }) => t.id === todo.id,
                        );
                        if (idx >= 0) todos.splice(idx, 1);
                      }}
                      style={{
                        padding: "0.125rem 0.5rem",
                        borderRadius: "0.25rem",
                        border: "none",
                        background: "transparent",
                        color: "#64748b",
                        cursor: "pointer",
                        fontSize: "0.875rem",
                      }}
                    >
                      &#10005;
                    </button>
                  </div>
                )}
              </For>
            </div>

            {/* Stats */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "0.8125rem",
                color: "#64748b",
              }}
            >
              <span>
                {remaining} of {total} remaining
              </span>
              <span>{filter}</span>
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
                todo.tsx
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
              Zustand immutable updates vs Solid setters vs Fast proxy mutation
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
                  React + Zustand
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  todo.tsx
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
                  todo.tsx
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
                  todo.tsx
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
                Mutate array
              </div>
              <code style={{ color: "#61dafb" }}>React: set([...todos, item])</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: setTodos(...)</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: todos.push(...)</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Toggle property
              </div>
              <code style={{ color: "#61dafb" }}>React: map + spread clone</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: setTodos(pred, "done", d =&gt; !d)</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: todo.done = !todo.done</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                State library
              </div>
              <code style={{ color: "#61dafb" }}>React: zustand / redux</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: solid-js/store</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: built-in store()</code>
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
