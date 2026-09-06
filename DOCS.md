# Fast — Documentation

> A complete, end-to-end, fine-grained reactive web framework built on Bun.

---

## Table of Contents

- [Overview](#overview)
- [Why Fast](#why-fast)
- [Getting Started](#getting-started)
  - [Installation](#installation)
  - [Project Structure](#project-structure)
  - [Your First Component](#your-first-component)
- [State Management](#state-management)
  - [state()](#state)
  - [store()](#store)
  - [compute()](#compute)
  - [query()](#query)
  - [form()](#form)
  - [Global State](#global-state)
- [Components & JSX](#components--jsx)
  - [Component Model](#component-model)
  - [Show — Conditional Rendering](#show--conditional-rendering)
  - [For — List Rendering](#for--list-rendering)
  - [Switch / Match — Multi-branch](#switch--match--multi-branch)
  - [ErrorBoundary](#errorboundary)
  - [Portal](#portal)
  - [Lazy](#lazy)
  - [Dynamic — PPR Boundary](#dynamic--ppr-boundary)
- [Events](#events)
  - [DOM Events](#dom-events)
  - [Lifecycle Events](#lifecycle-events)
  - [Synthetic Events](#synthetic-events)
- [Routing](#routing)
  - [Fast.url — Reactive URL](#fasturl--reactive-url)
  - [File-based Routing](#file-based-routing)
  - [Config-based Routing](#config-based-routing)
  - [Navigation](#navigation)
  - [Route Guards](#route-guards)
  - [Layouts & Outlet](#layouts--outlet)
- [Rendering Modes](#rendering-modes)
  - [Static](#static)
  - [ISR](#isr)
  - [PPR](#ppr)
  - [SSR](#ssr)
  - [Auto-detection](#auto-detection)
- [API Routes](#api-routes)
  - [Dual-response GET](#dual-response-get)
  - [Route Handlers](#route-handlers)
  - [Server Adapters](#server-adapters)
  - [Server State](#server-state)
- [Real-time](#real-time)
  - [live() — Server-Sent Events](#live--server-sent-events)
  - [channel() — WebSocket](#channel--websocket)
  - [Choosing Between Them](#choosing-between-them)
- [Database](#database)
  - [Setup](#setup)
  - [Schema](#schema)
  - [Querying](#querying)
  - [CLI Commands](#cli-commands)
- [Authentication](#authentication)
  - [Setup](#setup-1)
  - [Reactive Auth State](#reactive-auth-state)
  - [Route Guards](#route-guards-1)
  - [Built-in UI Components](#built-in-ui-components)
- [Fast Studio](#fast-studio)
- [Framework Comparison](#framework-comparison)
  - [vs React + Next.js](#vs-react--nextjs)
  - [vs SolidJS](#vs-solidjs)
  - [vs Svelte + SvelteKit](#vs-svelte--sveltekit)
  - [vs Vue + Nuxt](#vs-vue--nuxt)
  - [Feature Matrix](#feature-matrix)

---

## Overview

Fast is a **complete end-to-end web framework** built on Bun. It covers the entire stack — reactive UI, routing, SSR, database, authentication, and real-time — under one consistent mental model.

Its defining characteristic is **fine-grained reactivity**. Components execute **once**. When state changes, only the exact DOM nodes that depend on that state update. There is no virtual DOM, no diffing algorithm, and no manual memoization needed.

```
┌─────────────────────────────────────────────────────────────┐
│                        Fast Framework                       │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Compiler   │  │  Reactivity  │  │   JSX Factory    │  │
│  │  (TSX→DOM)   │  │   Engine     │  │  (real DOM ops)  │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │                   Core Primitives                     │  │
│  │   state()   store()   compute()   query()   form()   │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │    Router    │  │  SSR / SSG   │  │   Real-time      │  │
│  │  Fast.url   │  │  PPR / ISR   │  │  live() + ch()   │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Database   │  │     Auth     │  │   Fast Studio    │  │
│  │   fast/db   │  │  fast/auth  │  │  (dev dashboard) │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

**Core principles:**

| Principle | Meaning |
|---|---|
| Fine-grained by default | Only changed DOM nodes update — no unexpected re-renders |
| No virtual DOM | Direct DOM manipulation via reactive signal subscriptions |
| Components run once | Reactivity lives in primitives, not components |
| Close to native | Native HTML elements, native events, native browser APIs |
| Batteries included | Routing, state, forms, database, auth, real-time, dev studio |
| Bun-first | Uses `bun:sqlite`, `Bun.serve`, `Bun.env`, Bun's native bundler |
| TypeScript-first | Fully typed — discriminated unions, not optional nulls |

---

## Why Fast

### The problem with existing frameworks

**React** re-renders entire component subtrees on every state change. React 19's compiler automates memoization so you no longer reach for `useMemo`, `useCallback`, and `React.memo` by hand — but the underlying model is unchanged. Components still re-run. React still diffs a Virtual DOM tree before touching the DOM. The compiler is an optimization layer on top of a re-render architecture, not a replacement for one.

**SolidJS** solves the re-render problem with fine-grained reactivity, but it is a UI-only library. You still need to assemble your own database layer, auth solution, and dev tooling.

**Next.js** provides the full stack on top of React, but inherits all of React's rendering overhead, requires manual memoization, and ships a massive runtime.

### What Fast does differently

**1. Components run once, forever.**

In React, when `count` changes, `Counter()` re-runs:
```tsx
// React — function re-runs on every state change
function Counter() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(c => c + 1)}>{count}</button>
}
```

In Fast, the function runs once. The compiler wraps only the reactive expression in a `compute()`:
```tsx
// Fast — function runs once, only the text node updates
function Counter() {
  const count = state(0)
  return <button onClick={() => count.value++}>{count.value}</button>
  // Compiled: only the text node is a compute() that tracks count
}
```

**2. No manual optimization.**

React requires `useMemo` to avoid re-computing derived values:
```tsx
// React — must manually memoize to avoid recomputation
const fullName = useMemo(() => `${first} ${last}`, [first, last])
```

Fast's `compute()` is lazy and auto-tracked:
```ts
// Fast — automatically tracks dependencies, recomputes only when they change
const fullName = compute(() => `${user.first} ${user.last}`)
```

**3. One install, full stack.**

```bash
bun create fast my-app
cd my-app
bun fast dev
```

That single command gives you: reactive UI, file-based routing, SSR/SSG/PPR, API routes, SQLite database, session management, authentication, real-time via SSE and WebSocket, and Fast Studio running on port 3001.

**4. A consistent mental model.**

Every reactive need maps to a single primitive:

| Need | Primitive |
|---|---|
| Reactive value | `state()` |
| Reactive object | `store()` |
| Derived sync value | `compute()` |
| Derived async value | `query()` |
| Form state | `form()` |
| Global state | module-level `state()` / `store()` |
| Current URL | `Fast.url` |
| Server push | `live()` |
| Bidirectional real-time | `channel()` |

No hooks. No context providers. No HOCs. No render props. No virtual DOM keys (except `<For>`).

---

## Getting Started

### Installation

**Requirements:** Bun >= 1.1

```bash
# Create a new Fast app
bun create fast my-app

# Navigate into the project
cd my-app

# Start development server
bun fast dev
# App:    http://localhost:3000
# Studio: http://localhost:3001
```

### Project Structure

```
my-app/
  pages/
    layout.tsx              # Root layout — wraps every page
    page.tsx                # Home page  ( / )
    dashboard/
      layout.tsx            # Dashboard layout
      page.tsx              # /dashboard
      users/
        page.tsx            # /dashboard/users
        route.ts            # GET/POST /dashboard/users  (API)
        [id]/
          page.tsx          # /dashboard/users/:id
          route.ts          # GET/PUT/DELETE /dashboard/users/:id
          ws.ts             # WebSocket handler
  db/
    index.ts                # createDb() configuration
    schema.ts               # Drizzle table definitions
    seed.ts                 # Seed data
  auth.config.ts            # createAuth() configuration
  session.config.ts         # createSession() configuration
  server.ts                 # Elysia app entry point
```

### Your First Component

```tsx
// pages/page.tsx
import { state, compute } from "fast"

export default function HomePage() {
  const count = state(0)
  const doubled = compute(() => count.value * 2)

  return (
    <main>
      <h1>Hello Fast</h1>
      <p>Count: {count.value}</p>
      <p>Doubled: {doubled.value}</p>
      <button onClick={() => count.value++}>Increment</button>
      <button onClick={() => count.value--}>Decrement</button>
    </main>
  )
}
```

This component function runs **once**. Only the two `<p>` text nodes are reactive — wrapped in `compute()` by the compiler at build time. Clicking the button updates only those two text nodes in the DOM. Nothing else re-runs.

---

## State Management

Fast has five reactive primitives. They compose together and work identically on client and server.

---

### `state()`

Tracks a single value. Triggers updates when `.value` is replaced.

```ts
import { state } from "fast"

const count = state(0)

count.value         // read
count.value = 5     // write — notifies all subscribers
count.value++       // shorthand increment

// External subscription — returns an unsubscribe function
const unsub = count.subscribe((next, prev) => {
  console.log(`changed from ${prev} to ${next}`)
})
unsub() // stop listening
```

**When to use `state()` vs `store()`:**

Use `state()` for primitive values (numbers, strings, booleans) or when you want to replace an entire object at once. Use `store()` when you want to mutate individual properties of an object and get property-level granularity.

```ts
// state — replacing the whole value triggers update
const theme = state<"light" | "dark">("light")
theme.value = "dark"

// state with object — only triggers when the whole object is replaced
const user = state({ name: "Alice", age: 30 })
user.value = { ...user.value, age: 31 }  // replacement triggers update
user.value.age = 31                       // mutation does NOT trigger
```

**Comparison with React:**

```tsx
// React — hook, tied to component lifecycle
function Counter() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(c => c + 1)}>{count}</button>
}

// Fast — module-level primitive, works anywhere
const count = state(0)

function Counter() {
  return <button onClick={() => count.value++}>{count.value}</button>
}
```

Unlike `useState`, `state()` is not tied to a component. You can declare it at module level and share it across any number of components without context providers or prop drilling.

---

### `store()`

Tracks a plain object (or array) at the **property level** via a Proxy. Only components or computes that read a specific property re-run when that property changes.

```ts
import { store } from "fast"

const user = store({
  first: "John",
  last: "Doe",
  address: { city: "NYC", zip: "10001" }
})

user.first = "Jane"           // only updates things reading user.first
user.address.city = "LA"      // only updates things reading user.address.city
```

**Arrays work too:**

```ts
const items = store(["a", "b", "c"])

items[0] = "z"          // notifies index-0 subscribers only
items.push("d")         // notifies length subscribers
items.splice(1, 1)      // notifies affected indices
```

**Shallow mode — opt out of deep proxying:**

```ts
const config = store({ nested: { value: 1 } }, { shallow: true })
// config.nested is NOT proxied — mutations to it won't trigger updates
```

**Comparison with React's `useReducer` / Zustand:**

```tsx
// React + Zustand — boilerplate store definition
const useUserStore = create((set) => ({
  first: "John",
  last: "Doe",
  setFirst: (first) => set({ first }),
  setLast: (last) => set({ last }),
}))

// Fast — direct mutation, automatic tracking
const user = store({ first: "John", last: "Doe" })
user.first = "Jane"  // done
```

---

### `compute()`

Creates a derived value that auto-tracks its reactive dependencies and recomputes lazily when they change.

```ts
import { state, store, compute } from "fast"

const user = store({ first: "John", last: "Doe" })
const greeting = state("Hello")

const message = compute(() => `${greeting.value}, ${user.first} ${user.last}!`)

message.value  // "Hello, John Doe!"

user.first = "Jane"
message.value  // "Hello, Jane Doe!" — recomputed

user.address   // accessing an unread property — does NOT trigger message to recompute
```

**Key behavior:**
- Lazy — only recomputes when a dependency changes AND someone reads it
- Memoized — repeated reads return the cached value until deps change
- Precise tracking — only tracks properties actually read during the getter
- Subscribable — just like `state()`

```ts
const unsub = message.subscribe((next) => {
  document.title = next
})
```

**Comparison with React's `useMemo`:**

```tsx
// React 18 — must list dependencies manually
const fullName = useMemo(() => `${first} ${last}`, [first, last])

// React 19 + Compiler — compiler auto-inserts useMemo, no manual deps needed
// BUT: this still only memoizes the value inside a component render cycle.
// If the component re-renders for any other reason, fullName is re-evaluated.
const fullName = `${first} ${last}`   // compiler wraps this automatically

// Fast — standalone reactive node, not tied to any component
const fullName = compute(() => `${user.first} ${user.last}`)
```

Unlike `useMemo` (with or without the compiler), `compute()` is not bound to a component render cycle. It is a standalone reactive node in the dependency graph — it recomputes exactly when its dependencies change, regardless of what any component is doing.

---

### `query()`

An async version of `compute()`. Manages loading, error, and data state for async operations that depend on reactive values.

```ts
import { query } from "fast"

const userId = state(1)

const userQuery = query(() => fetch(`/api/users/${userId.value}`).then(r => r.json()))

userQuery.data     // T | null
userQuery.error    // Error | null
userQuery.loading  // boolean
userQuery.state    // 'idle' | 'loading' | 'success' | 'error'
```

**TypeScript narrows the discriminated union:**

```ts
if (userQuery.state === "success") {
  userQuery.data   // typed as T, never null
}
if (userQuery.state === "error") {
  userQuery.error  // typed as Error, never null
}
```

**Re-fetches automatically when dependencies change:**

```ts
// When userId.value changes, userQuery automatically cancels the in-flight
// request and starts a new one for the new ID.
userId.value = 2
```

**Manual control:**

```ts
userQuery.refetch()             // force re-fetch
userQuery.mutate(updatedUser)   // optimistic update — reverts on error
```

**Stale-while-revalidate:** Previous data stays visible while a new fetch is in flight. `loading` is true but `data` still holds the last successful result.

**SSR:** On the server, `query()` is awaited synchronously. The result is inlined into the HTML — no client-side waterfall.

**Comparison with React Query / TanStack Query:**

```tsx
// React Query — separate library, hook-based, component-scoped
function UserProfile({ id }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["user", id],
    queryFn: () => fetchUser(id),
  })
}

// Fast — built-in, module-level, re-fetches automatically when deps change
const userId = state(1)
const userQuery = query(() => fetchUser(userId.value))
```

---

### `form()`

Reactive form state with built-in validation, dirty/touched tracking, and submit handling.

```ts
import { form } from "fast"

const loginForm = form({
  validateOn: "blur+change",
  fields: {
    email: {
      value: "",
      validate: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : "Invalid email"),
    },
    password: {
      value: "",
      validate: (v) => (v.length >= 8 ? null : "Must be at least 8 characters"),
      validateOn: "change",  // override global setting per field
    },
  },
  onSubmit: async (values) => {
    const res = await fetch("/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify(values),
    })
    if (!res.ok) throw new Error("Invalid credentials")
  },
})

// Field state
loginForm.email.value      // reactive string
loginForm.email.error      // reactive string | null
loginForm.email.touched    // boolean — has the field been blurred?
loginForm.email.dirty      // boolean — does value differ from initial?

// Form state
loginForm.valid            // compute() — true when all fields pass
loginForm.submitting       // true during onSubmit
loginForm.submitError      // Error | null from onSubmit

// Actions
loginForm.submit()
loginForm.reset()
```

**Two-way binding in JSX — the `bind` prop:**

```tsx
function LoginPage() {
  return (
    <form onSubmit={(e) => { e.preventDefault(); loginForm.submit() }}>
      <input bind={loginForm.email} type="email" placeholder="Email" />
      {loginForm.email.error && <span>{loginForm.email.error}</span>}

      <input bind={loginForm.password} type="password" placeholder="Password" />
      {loginForm.password.error && <span>{loginForm.password.error}</span>}

      <button type="submit" disabled={loginForm.submitting}>
        {loginForm.submitting ? "Signing in..." : "Sign in"}
      </button>
    </form>
  )
}
```

The `bind` prop is handled by the compiler — it wires up `value` and the appropriate `onValueChange` handler automatically.

**Nested objects and arrays:**

```ts
const checkoutForm = form({
  fields: {
    address: {
      street: { value: "" },
      city:   { value: "" },
      zip:    { value: "" },
    },
    items: {
      type:    "array",
      initial: [{ name: "", qty: 1 }],
      fields:  { name: { value: "" }, qty: { value: 1 } },
    },
  },
})

checkoutForm.address.city.value
checkoutForm.items.items[0].name.value
checkoutForm.items.add({ name: "", qty: 1 })
checkoutForm.items.remove(0)
checkoutForm.items.move(0, 1)
```

**Validation modes:**

| Mode | Trigger |
|---|---|
| `"blur"` | Validate when field loses focus |
| `"change"` | Validate on every keystroke |
| `"submit"` | Validate only when form is submitted |
| `"blur+change"` | Validate on blur, then continuously on change after first blur |

**Comparison with React Hook Form:**

```tsx
// React Hook Form — separate library, hook-based
const { register, handleSubmit, formState: { errors } } = useForm()

// Fast — built-in, no library needed
const loginForm = form({ fields: { email: { value: "" } } })
```

---

### Global State

Because primitives are not tied to component lifecycle, global state is just a module export:

```ts
// store/auth.ts
import { store, compute } from "fast"

export const authStore = store({
  user: null as User | null,
  loading: true,
})

export const isSignedIn = compute(() => authStore.user !== null)
```

```tsx
// Any component — no provider needed
import { authStore, isSignedIn } from "~/store/auth"

function NavBar() {
  return (
    <Show when={isSignedIn.value}>
      <span>Welcome, {authStore.user?.name}</span>
    </Show>
  )
}
```

**Comparison with React Context / Redux / Zustand:**

```tsx
// React — requires Provider wrapping the tree
<AuthContext.Provider value={authState}>
  <App />
</AuthContext.Provider>

// Fast — no provider, import and use directly
import { authStore } from "~/store/auth"
```

---

## Components & JSX

### Component Model

Fast uses TSX with a custom JSX factory. Components are plain functions that return JSX. They run **exactly once** — not on every state change.

```tsx
// This function body runs once when the component mounts.
// Only the reactive expressions inside JSX update the DOM.
function UserCard({ userId }: { userId: number }) {
  const userQuery = query(() => fetchUser(userId))

  return (
    <div class="card">
      <Show when={userQuery.loading}>
        <span>Loading...</span>
      </Show>
      <Show when={userQuery.state === "success"}>
        <h2>{userQuery.data?.name}</h2>
        <p>{userQuery.data?.email}</p>
      </Show>
    </div>
  )
}
```

**Configure your `tsconfig.json`:**

```json
{
  "compilerOptions": {
    "jsxImportSource": "fast"
  }
}
```

---

### `<Show>` — Conditional Rendering

Mounts and unmounts its children based on a reactive condition. Use `fallback` for the else branch.

```tsx
const isLoggedIn = compute(() => authStore.user !== null)

function Header() {
  return (
    <header>
      <Show when={isLoggedIn.value} fallback={<a href="/login">Sign in</a>}>
        <UserMenu />
      </Show>
    </header>
  )
}
```

**Comparison with React:**

```tsx
// React — JSX conditional in render
{isLoggedIn ? <UserMenu /> : <a href="/login">Sign in</a>}

// Fast — explicit, compiler-optimized
<Show when={isLoggedIn.value} fallback={<a href="/login">Sign in</a>}>
  <UserMenu />
</Show>
```

`<Show>` is a reactive boundary. When `when` changes, only the content inside mounts/unmounts — the rest of the component stays untouched.

---

### `<For>` — List Rendering

Efficiently renders a list with keyed reconciliation. Only adds, removes, or reorders the DOM nodes that actually changed.

```tsx
const todos = store([
  { id: 1, text: "Buy milk", done: false },
  { id: 2, text: "Walk dog", done: true },
])

function TodoList() {
  return (
    <ul>
      <For each={todos} key="id">
        {(todo) => (
          <li style={{ textDecoration: todo.done ? "line-through" : "none" }}>
            <input
              type="checkbox"
              checked={todo.done}
              onChange={() => (todo.done = !todo.done)}
            />
            {todo.text}
          </li>
        )}
      </For>
    </ul>
  )
}
```

Adding `todos.push({ id: 3, text: "New task", done: false })` inserts a single `<li>` — no other nodes are touched.

**Comparison with React:**

```tsx
// React — re-renders the entire list on any array change
{todos.map((todo) => <TodoItem key={todo.id} todo={todo} />)}

// Fast — surgical DOM updates, only changed items re-render
<For each={todos} key="id">
  {(todo) => <TodoItem todo={todo} />}
</For>
```

---

### `<Switch>` / `<Match>` — Multi-branch

For more than two conditions, `<Switch>` evaluates `<Match>` branches in order and renders the first match.

```tsx
function StatusBadge({ status }: { status: "idle" | "loading" | "success" | "error" }) {
  return (
    <Switch>
      <Match when={status === "loading"}>
        <Spinner />
      </Match>
      <Match when={status === "success"}>
        <span class="badge green">Done</span>
      </Match>
      <Match when={status === "error"}>
        <span class="badge red">Failed</span>
      </Match>
      <Match when={true}>
        <span class="badge gray">Idle</span>
      </Match>
    </Switch>
  )
}
```

---

### `<ErrorBoundary>`

Catches errors thrown during rendering or from `query()` rejections in its subtree. Prevents the entire page from crashing.

```tsx
function Dashboard() {
  return (
    <ErrorBoundary fallback={(err) => (
      <div class="error-panel">
        <h2>Something went wrong</h2>
        <p>{err.message}</p>
      </div>
    )}>
      <ExpensiveDataTable />
    </ErrorBoundary>
  )
}
```

---

### `<Portal>`

Renders its children into a different DOM node — useful for modals and tooltips that need to escape the current stacking context.

```tsx
function Modal({ open, onClose }) {
  return (
    <Show when={open}>
      <Portal to="body">
        <div class="modal-overlay" onClick={onClose}>
          <div class="modal-content" onClick={(e) => e.stopPropagation()}>
            <slot />
          </div>
        </div>
      </Portal>
    </Show>
  )
}
```

---

### `<Lazy>`

Lazily loads a component chunk. Shows a fallback while the chunk is fetching. Enables route-level code splitting automatically.

```tsx
const HeavyChart = () => import("./HeavyChart")

function AnalyticsPage() {
  return (
    <div>
      <h1>Analytics</h1>
      <Lazy component={HeavyChart} fallback={<Skeleton height={300} />} />
    </div>
  )
}
```

---

### `<Dynamic>` — PPR Boundary

Marks a section of the page as a "dynamic hole" in Partial Pre-rendering. The static shell is pre-rendered at build time; the `<Dynamic>` region is filled at request time.

```tsx
function ProductPage() {
  return (
    <div>
      <ProductDetails />         {/* pre-rendered at build */}
      <ProductImages />          {/* pre-rendered at build */}

      <Dynamic fallback={<PriceSkeleton />}>
        <PersonalizedPrice />    {/* filled at request time — per-user */}
      </Dynamic>

      <Dynamic client>
        <InteractiveChart />     {/* client-only, never SSR'd */}
      </Dynamic>
    </div>
  )
}
```

---

## Events

### DOM Events

Standard DOM events use camelCase props. Both camelCase and native lowercase are supported.

```tsx
<button onClick={handleClick} />
<button onclick={handleClick} />   // also valid

<input onChange={handleChange} />
<form onSubmit={(e) => { e.preventDefault(); submit() }} />
```

Events are delegated at the document root — a single listener per event type routes to the correct handler. No per-element listener overhead.

---

### Lifecycle Events

Lifecycle events fire at mount/unmount time and are handled by Fast's scheduler, not the DOM event system.

```tsx
<div
  onMount={() => {
    // Runs after this element is inserted into the DOM
    startAnimation()
  }}
  onUnmount={() => {
    // Runs before this element is removed from the DOM
    stopAnimation()
  }}
  onRender={() => {
    // Runs after every reactive update to this element
  }}
  onBeforeRender={() => {
    // Return false to cancel the pending update
    return shouldUpdate()
  }}
/>
```

**Comparison with React lifecycle hooks:**

```tsx
// React — useEffect with cleanup
useEffect(() => {
  startAnimation()
  return () => stopAnimation()
}, [])

// Fast — declarative, co-located with the element
<div onMount={startAnimation} onUnmount={stopAnimation} />
```

---

### Synthetic Events

Fast provides higher-level events built on native browser APIs.

| Event | Description |
|---|---|
| `onValueChange` | Fires only when the value differs from the previous value |
| `onDebouncedChange` | Debounced input — configurable delay in milliseconds |
| `onTrimmedChange` | Fires with whitespace-stripped value |
| `onClickOutside` | Click detected outside the element's subtree |
| `onLongPress:500` | Sustained press — configurable duration |
| `onVisible` / `onHidden` | IntersectionObserver — viewport enter/leave |
| `onResize` | ResizeObserver — element dimension change |
| `onFocusWithin` / `onBlurWithin` | Focus enters/leaves the element's subtree |

```tsx
<input onDebouncedChange={(value) => search(value)} />

<div onClickOutside={closeDropdown}>
  <Dropdown />
</div>

<img
  onVisible={() => loadHighResVersion()}
  onHidden={() => pauseAutoplay()}
/>

<textarea onTrimmedChange={(v) => setContent(v)} />
```

---

## Routing

### `Fast.url` — Reactive URL

`Fast.url` is a reactive singleton. Every part of the URL is a signal — reading it inside `compute()` or JSX creates a subscription.

```ts
Fast.url.href       // full URL string — writable, triggers navigation
Fast.url.pathname   // path only
Fast.url.query      // parsed query params object  { page: "2", sort: "name" }
Fast.url.params     // matched route params          { id: "42" }
Fast.url.hash       // hash fragment
Fast.url.pending    // true while loading a route chunk
Fast.url.from       // previous route pathname
Fast.url.to         // target pathname during pending navigation
```

---

### File-based Routing

Drop files into `pages/` and Fast auto-generates the route config.

```
pages/
  layout.tsx              →  Root layout (wraps all pages)
  page.tsx                →  GET /
  about/
    page.tsx              →  GET /about
  blog/
    page.tsx              →  GET /blog
    [slug]/
      page.tsx            →  GET /blog/:slug
  dashboard/
    layout.tsx            →  Dashboard layout
    page.tsx              →  GET /dashboard
    users/
      page.tsx            →  GET /dashboard/users
      route.ts            →  API: GET/POST /dashboard/users
      [id]/
        page.tsx          →  GET /dashboard/users/:id
        route.ts          →  API: GET/PUT/DELETE /dashboard/users/:id
        ws.ts             →  WebSocket /dashboard/users/:id
```


### Routes are classified by what they export

A filename does not decide what a file is; its exports do.

| Exports | Serves |
|---|---|
| `default` | a page |
| `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS` | those methods |
| both | one URL, answering both |

`page.tsx` and `route.ts` are simply the two common cases, and both keep
working exactly as before. What is new is that neither name is required, and
one file may do both jobs:

```
pages/
  explore.tsx     →  /explore          (default export only)
  hashtags.tsx    →  /hashtags         (default + GET + POST)
  api/
    riffs.ts      →  /api/riffs        (methods only, no page)
```

`explore.tsx`, `explore/index.tsx` and `explore/page.tsx` are equivalent. Two
files claiming the same capability for one path is an error at startup, naming
both files; a page in one file and its handlers in another is the classic pair
and merges into one route.

A unified file looks like this:

```tsx
import { trendingTags } from "../lib/tags.server"

export const GET = ({ query }) => ({ tags: trendingTags(query.limit) })

export const POST = ({ request, body }) => followTag(request, body.tag)

export default function TagsPage() {
  // ...
}
```

Config exports (`title`, `renderMode`, `revalidate`, `navigation`) sit beside
handlers without ambiguity: method names are uppercase, config names are not.

### In production

`fast build` emits a route manifest and `fast start` serves from it. Pages,
route handlers and websockets all work, and request discrimination behaves
exactly as in dev, because both environments dispatch from the same route table:
dev fills it by walking `pages/`, a built server fills it from the manifest.

The manifest is generated code. Its paths are project-relative, so a build made
on one machine runs on another, and its modules are statically imported so the
bundler includes every handler and the standalone binary has them without a
source tree. It is not meant to be edited.

If the build finds routes the manifest would not carry, it fails and names them
rather than producing a server that answers 404 forever.

### Which one answers a GET

Only `GET` is ambiguous. There is no HTML rendering path for the other methods,
so they always reach the handler, and a method with no handler gets `405` with
an `Allow` header.

For `GET`, the decision reads `Sec-Fetch-Dest`, a header the browser sets itself:

```
X-Fast-Nav: 1                    →  JSON navigation partial
Sec-Fetch-Dest: document         →  render the page
Sec-Fetch-Dest: anything else    →  GET handler
header absent (curl, servers)
    Accept: application/json     →  GET handler
    otherwise                    →  render the page
```

`Accept` alone cannot tell these apart. A bare `fetch("/explore")` sends
`Accept: */*`, which is indistinguishable from a document request, so it would
receive HTML. `Sec-Fetch-Dest` answers the question directly and needs nothing
from the caller.

### Keeping server code out of the browser

Co-locating a handler with a page means the handler's imports, a database
handle, a session secret, password hashing, are reachable from a module the
browser loads. Two things prevent that.

The handler exports are removed from the client build. Everything else in the
file comes through byte-identical, so the page the browser runs is the page you
wrote.

Anything a handler reaches for goes behind a `.server` module. A file named
`*.server.ts` is replaced in the client build with stand-ins carrying the same
export names, each of which throws if it is ever touched:

```ts
// lib/tags.server.ts, never reaches the browser
import { db } from "./db"
export function trendingTags(limit) { /* ... */ }
```

Route the whole handler body through that one module and the client build has
exactly one thing to stub. If a server value does slip into browser code, the
stub throws immediately and names the file, rather than failing later as
`undefined is not a function`.

A `*.server.*` file directly under `pages/` is rejected at startup: under
`pages/` a file is a route, and a route that is also a stubbed module has no
coherent meaning.

---

### Config-based Routing

For programmatic control or when you need render mode overrides:

```ts
import { createRouter } from "fast"

export default createRouter([
  {
    path: "/",
    page: HomePage,
    render: "static",
  },
  {
    path: "/dashboard",
    layout: DashboardLayout,
    render: "ssr",
    guard: auth.required,
    children: [
      { path: "users",     page: UsersPage },
      { path: "users/:id", page: UserDetailPage },
    ],
  },
  {
    path: "/blog/:slug",
    page: BlogPostPage,
    render: "isr",
    revalidate: 3600,   // regenerate every hour
  },
])
```

---

### Navigation

**Declarative — enhanced `<a>` tag:**

```tsx
<a href="/dashboard">Dashboard</a>

// With prefetching and active state
<a
  href="/dashboard"
  prefetch                    // preload the route chunk on hover/focus
  priority="high"             // eager prefetch
  match="exact"               // active only on exact match (not prefix)
  data-active="active"        // CSS class applied when route is active
>
  Dashboard
</a>
```

The compiler intercepts `<a>` clicks and performs SPA navigation via `Fast.url`. No special `<Link>` component needed.

**Programmatic:**

```ts
// Triggers SPA navigation, updates Fast.url, loads the route chunk
Fast.url.href.value = "/dashboard/users/42"

// Navigate with query params
Fast.url.href.value = `/search?q=${encodeURIComponent(query)}`
```

---

### Route Guards

Guards run before a route renders. Return `redirect()` to send the user elsewhere.

```ts
import { redirect } from "fast"

// Built-in guards from fast/auth
guard: auth.required          // must be signed in
guard: auth.guest             // must be signed out
guard: auth.role("admin")     // must have specific role
guard: auth.plan("pro")       // must have specific plan

// Custom async guard
guard: async ({ cookies, params }) => {
  const user = await getUser(cookies)
  if (!user) return redirect("/login")
  if (!user.canView(params.id)) return redirect("/403")
}
```

---

### Layouts & Outlet

Layouts wrap pages and persist across navigations within their route group. They mount once and never unmount as you navigate between child routes.

```tsx
// pages/dashboard/layout.tsx
import { Outlet } from "fast"

export default function DashboardLayout() {
  return (
    <div class="dashboard">
      <nav>
        <a href="/dashboard">Overview</a>
        <a href="/dashboard/users">Users</a>
        <a href="/dashboard/settings">Settings</a>
      </nav>
      <main>
        <Outlet />   {/* matched child page renders here */}
      </main>
    </div>
  )
}
```

`<Outlet>` is a `compute()` on `Fast.url.pathname` — navigating between `/dashboard/users` and `/dashboard/settings` updates only the `<Outlet>` region. The `<nav>` and surrounding layout DOM nodes are never touched.

---

## Rendering Modes

Fast supports four rendering modes. Each page can use a different mode.

### Static

Pre-rendered at build time. Served from CDN. Best for content that doesn't change per request.

```ts
// route config
{ path: "/about", page: AboutPage, render: "static" }

// or in the page file
export const config = { render: "static" }
```

Use for: marketing pages, docs, blog posts.

---

### ISR

Incremental Static Regeneration — pre-rendered at build, then regenerated in the background at a configurable interval. Stale content is served immediately; regeneration happens without blocking requests.

```ts
export const config = {
  render: "isr",
  revalidate: 3600,   // regenerate every hour
}
```

Use for: product catalog pages, pricing, content that updates periodically but doesn't need to be real-time.

---

### PPR

Partial Pre-rendering — the page shell is pre-rendered at build time (served from CDN), and `<Dynamic>` regions are filled at request time (edge function). First byte is instant; personalized content fills in without a loading state from the user's perspective.

```tsx
export const config = { render: "ppr" }

export default function ProductPage() {
  return (
    <div>
      {/* These are pre-rendered at build — lightning fast */}
      <ProductHeader />
      <ProductGallery />
      <ProductDescription />

      {/* This is filled at request time — per-user price */}
      <Dynamic fallback={<PriceSkeleton />}>
        <PersonalizedPrice />
      </Dynamic>

      {/* Client-only — loaded after hydration */}
      <Dynamic client>
        <ReviewsWidget />
      </Dynamic>
    </div>
  )
}
```

Use for: e-commerce product pages, content with personalization.

---

### SSR

Server-Side Rendering — full page rendered on every request. Supports reading cookies, session, headers.

```tsx
export const config = { render: "ssr" }

export default function DashboardPage() {
  // query() is awaited synchronously on the server
  const statsQuery = query(() => fetchStats(Fast.server?.user?.id))

  return (
    <div>
      <h1>Welcome back, {Fast.server?.user?.name}</h1>
      <Show when={statsQuery.state === "success"}>
        <StatsGrid data={statsQuery.data} />
      </Show>
    </div>
  )
}
```

Use for: dashboards, auth-gated pages, pages that need request-time data.

---

### Auto-detection

Fast analyzes each page's reactive dependency chain at build time and infers the optimal rendering mode:

| Dependencies | Inferred mode |
|---|---|
| No `query()`, no runtime signals | `static` |
| `query()` with no runtime deps | `static` (data fetched at build) |
| `query()` depends on `Fast.url.params` | `ppr` |
| Reads `Fast.server?.user` or auth state | `ssr` |

You can always override with an explicit `export const config`.

---

## API Routes

### Dual-response GET

The same URL serves different content depending on the request type. This means your HTML page and your API endpoint share the same URL.

| Request type | Detection | Response |
|---|---|---|
| Browser navigation | `Accept: text/html` | Full SSR HTML page |
| Fast SPA navigation | `X-Fast-Nav: 1` | JSON partial (layout stays mounted) |
| API client / `fetch()` | `Accept: application/json` | Raw JSON from route handler |

```
GET /dashboard/users
  → Browser:  full rendered HTML
  → SPA nav:  { data: [...], title: "Users" }
  → API call: { data: [...] }
```

---

### Route Handlers

Create a `route.ts` file alongside a `page.tsx` to define API handlers for that route.

```ts
// pages/dashboard/users/route.ts
import { db } from "~/db"
import { users } from "~/db/schema"

export async function GET({ user }) {
  // user is derived from auth middleware
  const data = await db.select().from(users)
  return { data }
}

export async function POST(req: Request) {
  const body = await req.json()
  const [created] = await db.insert(users).values(body).returning()
  return { data: created }
}
```

```ts
// pages/dashboard/users/[id]/route.ts
export async function GET({ params }) {
  const user = await db.select().from(users).where(eq(users.id, params.id)).get()
  if (!user) return new Response("Not found", { status: 404 })
  return { data: user }
}

export async function PUT(req: Request, { params }) {
  const body = await req.json()
  const [updated] = await db.update(users).set(body).where(eq(users.id, params.id)).returning()
  return { data: updated }
}

export async function DELETE({ params }) {
  await db.delete(users).where(eq(users.id, params.id))
  return { success: true }
}
```

---

### Server Adapters

Plug Fast into your preferred HTTP server:

```ts
// server.ts — Elysia (recommended, Bun-native)
import { Elysia } from "elysia"
import { fast } from "fast/elysia"

const app = new Elysia()
  .use(fast())
  .derive(async ({ cookies }) => ({
    user: await auth.getUser(cookies),
  }))
  .listen(3000)

// server.ts — Hono
import { Hono } from "hono"
import { fast } from "fast/hono"

const app = new Hono().route("/", fast())

// server.ts — Express
import express from "express"
import { fast } from "fast/express"

express().use(fast()).listen(3000)
```

---

### Server State

Access request-time context during SSR via `Fast.server`:

```ts
// Available during SSR render — null on the client
Fast.server?.cookies
Fast.server?.headers
Fast.server?.session
Fast.server?.user
```

**Cookies in route handlers:**

```ts
export async function GET({ cookies }) {
  const theme = cookies.get("theme")
  cookies.set("theme", "dark", { httpOnly: true, maxAge: 86400 * 30 })
  cookies.delete("old-theme")
  return { theme }
}
```

**Session:**

```ts
// session.config.ts
export const session = createSession({
  adapter: "cookie",   // or "database" | "redis"
  secret: Bun.env.SESSION_SECRET,
  maxAge: 60 * 60 * 24 * 7,
})

// route handler
export async function POST(req: Request, { cookies }) {
  const body = await req.json()
  const user = await validateCredentials(body)
  await session.set(cookies, { userId: user.id, role: user.role })
  return redirect("/dashboard")
}

export async function GET({ cookies }) {
  const { userId } = await session.get(cookies)
  return { data: await getUser(userId) }
}
```

---

## Real-time

### `live()` — Server-Sent Events

One-directional server-to-client streaming. Best for notifications, live feeds, dashboards.

**Client:**

```ts
import { live } from "fast"

const feed = live("/api/notifications", {
  reconnect: {
    maxAttempts: 10,
    backoff: "exponential",
    maxDelay: 30_000,
    jitter: true,
  },
})

feed.data     // reactive — updates on every SSE event
feed.state    // 'connecting' | 'connected' | 'reconnecting' | 'disconnected'

feed.on("notification", (data) => notifications.push(data))
feed.on("badge", (count) => badgeCount.value = count)

feed.close()
feed.reconnect()
```

**In JSX:**

```tsx
function NotificationBell() {
  const feed = live("/api/notifications")

  return (
    <div>
      <Show when={feed.state === "connected"}>
        <span class="badge">{feed.data?.count}</span>
      </Show>
    </div>
  )
}
```

**Server (`route.ts`):**

```ts
export async function GET({ sse, cookies }) {
  const user = await auth.getUser(cookies)

  return sse(async (emit, { lastEventId }) => {
    // Replay missed events after reconnect
    if (lastEventId) {
      const missed = await db.getNotificationsSince(user.id, lastEventId)
      missed.forEach((n) => emit("notification", n, { id: n.id }))
    }

    // Subscribe to live updates
    const unsub = pubsub.subscribe(`user:${user.id}`, (event) => {
      emit(event.type, event.data, { id: event.id })
    })

    // Return cleanup function
    return unsub
  })
}
```

**Reliability features:**
- Last-Event-ID header — server replays missed events after reconnect
- 25-second heartbeat — keeps the connection alive through proxies
- Exponential backoff — automatic reconnect with configurable delays
- HTTP/2 multiplexing — multiple `live()` connections share one TCP connection

---

### `channel()` — WebSocket

Bidirectional, typed WebSocket. Best for chat, collaborative features, multiplayer.

**Client:**

```ts
import { channel } from "fast"

// Fully typed event map
type ChatEvents = {
  message:  { text: string; userId: string; timestamp: number }
  typing:   { userId: string }
  presence: { users: string[] }
}

const chat = channel<ChatEvents>("/ws/chat/room-1", {
  queue: {
    enabled:  true,
    maxSize:  100,
    strategy: "drop-old",   // queue messages while disconnected
  },
})

chat.send("message", { text: "Hello!", userId: "me", timestamp: Date.now() })
chat.send("typing",  { userId: "me" })

chat.on("message",  (msg)  => messages.push(msg))
chat.on("presence", (data) => onlineUsers.value = data.users)

chat.state     // 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
chat.close()
```

**Server (`ws.ts`):**

```ts
export default {
  open(ws) {
    const roomId = ws.params.roomId
    ws.join(roomId)
    // Broadcast updated presence to all users in the room
    ws.broadcast(roomId, {
      type: "presence",
      users: getOnlineUsers(roomId),
    })
  },

  message(ws, event) {
    if (event.type === "message") {
      // Persist and broadcast
      db.insert(messages).values(event.data)
      ws.broadcast(ws.params.roomId, event)
    }
    if (event.type === "typing") {
      ws.broadcast(ws.params.roomId, event, { exclude: ws.id })
    }
  },

  close(ws) {
    ws.leave(ws.params.roomId)
    ws.broadcast(ws.params.roomId, {
      type: "presence",
      users: getOnlineUsers(ws.params.roomId),
    })
  },
}
```

---

### Choosing Between Them

```
Server pushes data only          →  live()    (SSE)
User triggers occasional updates →  live() + fetch POST
Chat, collaborative, multiplayer →  channel() (WebSocket)
```

SSE is simpler, works over HTTP/2 natively, and is easier to scale. Use WebSocket only when you need high-frequency bidirectional messaging.

---

## Database

### Setup

```ts
// db/index.ts
import { createDb } from "fast/db"
import * as schema from "./schema"

export const db = createDb({
  adapter: Bun.env.DB_ADAPTER ?? "sqlite",
  schema,
  url: Bun.env.DATABASE_URL ?? "fast.db",
})
```

| Adapter | Driver | Use case |
|---|---|---|
| `sqlite` | Bun native `bun:sqlite` | Development, edge, small apps |
| `postgres` | Drizzle + `postgres.js` | Production |
| `mysql` | Drizzle + `mysql2` | Production |
| `libsql` | Drizzle + `libsql` | Turso edge SQLite |

---

### Schema

Fast/db re-exports Drizzle's schema builders:

```ts
// db/schema.ts
import { table, text, integer, boolean, timestamp } from "fast/db"

export const users = table("users", {
  id:        integer().primaryKey().autoincrement(),
  name:      text().notNull(),
  email:     text().unique().notNull(),
  role:      text().default("user"),
  createdAt: timestamp().defaultNow(),
})

export const posts = table("posts", {
  id:        integer().primaryKey().autoincrement(),
  title:     text().notNull(),
  body:      text().notNull(),
  published: boolean().default(false),
  authorId:  integer().references(() => users.id),
  createdAt: timestamp().defaultNow(),
})
```

---

### Querying

Use the full Drizzle query API:

```ts
import { db } from "~/db"
import { users, posts } from "~/db/schema"
import { eq, and, desc } from "drizzle-orm"

// Select all
const allUsers = await db.select().from(users)

// With where clause
const admins = await db.select().from(users).where(eq(users.role, "admin"))

// Joins
const postsWithAuthor = await db
  .select({ post: posts, author: users })
  .from(posts)
  .innerJoin(users, eq(posts.authorId, users.id))
  .where(eq(posts.published, true))
  .orderBy(desc(posts.createdAt))

// Insert
const [newUser] = await db.insert(users).values({ name: "Alice", email: "alice@example.com" }).returning()

// Update
await db.update(users).set({ role: "admin" }).where(eq(users.id, userId))

// Delete
await db.delete(users).where(eq(users.id, userId))
```

---

### CLI Commands

```bash
bun fast db:push       # dev — sync schema directly to database (no migration files)
bun fast db:migrate    # prod — generate and run migration files
bun fast db:rollback   # revert last migration
bun fast db:seed       # run db/seed.ts
bun fast db:studio     # open Drizzle Studio (visual database browser)
```

---

## Authentication

### Setup

```ts
// auth.config.ts
import { createAuth } from "fast/auth"
import { email, google, github, magicLink, otp } from "fast/auth/providers"

export const auth = createAuth({
  providers: [
    email({ verification: true, passwordReset: true }),
    google({
      clientId:     Bun.env.GOOGLE_CLIENT_ID,
      clientSecret: Bun.env.GOOGLE_CLIENT_SECRET,
    }),
    github({
      clientId:     Bun.env.GITHUB_CLIENT_ID,
      clientSecret: Bun.env.GITHUB_CLIENT_SECRET,
    }),
    magicLink(),
    otp({ via: "email" }),
  ],
  session: {
    adapter: "cookie",
    maxAge:  60 * 60 * 24 * 7,
  },
  user: {
    // Extend the default user schema
    fields: {
      role: text().default("user"),
      plan: text().default("free"),
    },
  },
})
```

**Auto-generated auth routes:**

```
POST  /auth/sign-up/email
POST  /auth/sign-in/email
POST  /auth/sign-out
GET   /auth/session
GET   /auth/callback/:provider
POST  /auth/magic-link/send
POST  /auth/otp/send
POST  /auth/otp/verify
POST  /auth/password/reset
POST  /auth/password/reset/confirm
```

---

### Reactive Auth State

```ts
import { auth } from "~/auth.config"

auth.user       // store() — current User object or null
auth.session    // store() — current Session or null
auth.signedIn   // compute() — boolean
auth.loading    // state() — true during initial session check
```

```tsx
function ProfileButton() {
  return (
    <Show when={auth.signedIn.value} fallback={<a href="/login">Sign in</a>}>
      <button>{auth.user?.name}</button>
    </Show>
  )
}
```

---

### Route Guards

```ts
// In route config
{ path: "/dashboard", guard: auth.required, page: DashboardPage }
{ path: "/login",     guard: auth.guest,    page: LoginPage }
{ path: "/admin",     guard: auth.role("admin"), page: AdminPage }
{ path: "/pro",       guard: auth.plan("pro"),   page: ProPage }
```

---

### Built-in UI Components

Pre-built, unstyled auth components that wire up to your `auth.config.ts`:

```tsx
import {
  SignIn,
  SignUp,
  OAuthButtons,
  UserMenu,
  UserAvatar,
  UserName,
  SignOutButton,
  MagicLinkForm,
  OTPForm,
} from "fast/auth/components"

function LoginPage() {
  return (
    <SignIn
      providers={["google", "github", "email"]}
      redirectTo="/dashboard"
    />
  )
}

function NavBar() {
  return (
    <UserMenu>
      <UserAvatar />
      <UserName />
      <SignOutButton />
    </UserMenu>
  )
}
```

---

## Fast Studio

Fast Studio is a built-in development dashboard. It starts automatically on port 3001 when you run `bun fast dev`. It is completely tree-shaken from production builds.

```bash
bun fast dev
# App:    http://localhost:3000
# Studio: http://localhost:3001
```

| Panel | What you can do |
|---|---|
| **Route Explorer** | View all routes, their render mode, HTTP methods, guard status, and active SSE/WS connection counts |
| **API Playground** | Send requests to any route as html/nav/api type, inspect responses, copy as curl/fetch |
| **Reactivity Graph** | Live visualization of the signal dependency tree, highlight all dependents of a node, detect circular dependencies |
| **Real-time Monitor** | Stream live SSE/WS events, pause and replay, manually emit events for testing |
| **Component Inspector** | Browse the component tree, inspect props, active signal subscriptions, re-render count, PPR boundaries |
| **Form Inspector** | View all active `form()` instances, live field state, validation rules, submit history |
| **Session & Auth Inspector** | View active sessions, force-expire a session, read the auth event log |
| **Database Viewer** | Drizzle Studio embed, migration history, query runner, seed runner, ER diagram |
| **Server Logs** | Structured request log, SSR errors, hydration mismatch warnings |
| **Build Analyzer** | Bundle sizes, static vs dynamic page distribution, PPR boundary map |

No configuration needed. No browser extension needed. It is part of the framework.

---

## Framework Comparison

### vs React + Next.js

React's rendering model is **Virtual DOM + re-render cycle**. When state changes, the component function re-runs, React diffs the new output against the previous virtual tree, and patches the real DOM. This has always been the optimization target — minimize re-renders and unnecessary diffing.

**React Compiler (React 19+)** is React's answer to this. The compiler statically analyzes your component and automatically inserts `useMemo`, `useCallback`, and `React.memo` where it determines they are safe. This removes the manual memoization burden that React developers have carried for years.

However, the React Compiler changes the ergonomics of React — it does not change the underlying model:

- Components **still re-run** when their state or props change. The compiler skips a re-run only when it can prove the inputs are identical to the previous render (memoization). This is coarse-grained optimization at the **component boundary**.
- The Virtual DOM **still exists**. After a component re-runs, React still diffs the new vDOM tree against the previous one before touching the DOM.
- Reactivity is still **pull-based**: React re-renders a component and then figures out what changed. Fast is **push-based**: a signal change directly notifies only the DOM nodes subscribed to it — no component re-run, no diffing.
- The compiler requires code to follow the [Rules of React](https://react.dev/reference/rules) strictly. Components with impure patterns or certain dynamic shapes cannot be compiled and silently fall back to unoptimized behavior.

Fast's fine-grained reactivity is a fundamentally different architecture. The component is not the unit of update — the individual DOM node is. There is no optimization layer to add on top because there is nothing to optimize away.

```tsx
// React 19 with Compiler — compiler auto-memoizes, but Counter still re-runs
// when count changes. React diffs the vDOM output before touching the DOM.
function Counter() {
  const [count, setCount] = useState(0)
  console.log("re-rendering Counter")   // still fires on every increment
  return (
    <div>
      <p>{count}</p>
      <button onClick={() => setCount(c => c + 1)}>+</button>
    </div>
  )
}
// React Compiler makes this equivalent to wrapping everything in React.memo +
// useMemo, but the re-render + vDOM diff still happens when count changes.

// Fast — component runs once, ever. Only the <p> text node is updated in the DOM.
function Counter() {
  const count = state(0)
  console.log("mounting Counter")       // fires exactly once
  return (
    <div>
      <p>{count.value}</p>
      <button onClick={() => count.value++}>+</button>
    </div>
  )
}
// No compiler needed. No memoization needed. No vDOM diff needed.
// The text node inside <p> is a compute() — it updates directly when count changes.
```

**Where React Compiler still falls short:**

```tsx
// Expensive sibling — React Compiler cannot skip re-rendering ExpensiveList
// when only the counter changes, because they share the same component scope.
function Dashboard() {
  const [count, setCount] = useState(0)
  return (
    <div>
      <p>{count}</p>
      <button onClick={() => setCount(c => c + 1)}>+</button>
      <ExpensiveList />   {/* re-renders every time count changes */}
    </div>
  )
}
// Fix requires splitting into separate components + memo — manual restructuring.

// Fast — ExpensiveList never re-renders. Only the <p> text node updates.
function Dashboard() {
  const count = state(0)
  return (
    <div>
      <p>{count.value}</p>
      <button onClick={() => count.value++}>+</button>
      <ExpensiveList />   {/* runs once, never touched again */}
    </div>
  )
}
```

**Comparison table:**

| | React 18 (no compiler) | React 19 + Compiler | Fast |
|---|---|---|---|
| Rendering model | Virtual DOM, diffing | Virtual DOM, diffing | Fine-grained, signal-based |
| Component re-runs on state change | Yes | Yes (skipped only if inputs identical) | Never |
| Memoization | Manual | Automatic (compiler) | Not needed |
| vDOM diff on update | Yes | Yes | No |
| Update granularity | Component subtree | Component subtree | Individual DOM node |
| State primitive | `useState` (hook, component-scoped) | `useState` (hook, component-scoped) | `state()` (module-level, shareable) |
| Derived state | `useMemo` with manual deps | `useMemo` auto-inserted by compiler | `compute()` (auto-tracked) |
| Async state | TanStack Query (external) | TanStack Query (external) | `query()` (built-in) |
| Global state | Context / Redux / Zustand | Context / Redux / Zustand | Module-level `store()` |
| Forms | React Hook Form (external) | React Hook Form (external) | `form()` (built-in) |
| Router | Next.js router | Next.js router | `Fast.url` + file routing |
| Runtime | Node.js / Edge | Node.js / Edge | Bun |
| Database | External (Prisma, Drizzle) | External (Prisma, Drizzle) | `fast/db` (built-in) |
| Auth | NextAuth / Clerk (external) | NextAuth / Clerk (external) | `fast/auth` (built-in) |
| Real-time | External (Socket.io, Ably) | External (Socket.io, Ably) | `live()` + `channel()` (built-in) |
| Dev studio | None | None | Fast Studio (built-in) |

---

### vs SolidJS

SolidJS pioneered fine-grained reactivity in the browser and is the closest conceptual match to Fast. Components run once, signals are explicit, and the DOM is updated surgically.

The key difference is scope. SolidJS is a UI library. It has no database layer, no built-in auth, no real-time primitives, no SSR pipeline with PPR/ISR support, and no dev studio. You assemble these from separate packages.

Fast provides everything in one coherent package designed to work together.

| | SolidJS | Fast |
|---|---|---|
| Rendering model | Fine-grained | Fine-grained |
| Component execution | Runs once | Runs once |
| Reactive primitives | `createSignal`, `createStore`, `createMemo`, `createResource` | `state()`, `store()`, `compute()`, `query()`, `form()` |
| Full-stack | No (UI only) | Yes |
| Database | External | Built-in |
| Auth | External | Built-in |
| Real-time | External | Built-in |
| Dev studio | None | Built-in |
| Runtime | Browser / Node | Bun |

**Reactive primitives — side by side:**

```ts
// SolidJS
const [count, setCount] = createSignal(0)
const doubled = createMemo(() => count() * 2)
setCount(count() + 1)

// Fast
const count = state(0)
const doubled = compute(() => count.value * 2)
count.value++
```

---

### vs Svelte + SvelteKit

Svelte compiles away reactivity at build time — reactive variables are compiled into direct DOM assignments. This eliminates the runtime overhead of a reactive system, but requires a proprietary template syntax.

Fast reactivity is explicit through primitives and runs at runtime. The tradeoff: slightly more verbose syntax, but the reactive model is plain TypeScript — no template compiler magic.

| | Svelte + SvelteKit | Fast |
|---|---|---|
| Reactivity | Compiler transform (implicit) | Explicit primitives (runtime) |
| Template syntax | Proprietary `.svelte` format | TSX (standard TypeScript) |
| Type safety | Partial (template expressions limited) | Full TypeScript, no gaps |
| Full-stack | Yes (SvelteKit) | Yes |
| Database | External | Built-in |
| Auth | External | Built-in |
| Real-time | External | Built-in |
| Dev studio | None | Built-in |

```svelte
<!-- Svelte — reactive via compiler transform -->
<script>
  let count = 0
  $: doubled = count * 2
</script>
<button on:click={() => count++}>{count} (doubled: {doubled})</button>
```

```tsx
// Fast — reactive via explicit primitives, plain TypeScript
function Counter() {
  const count = state(0)
  const doubled = compute(() => count.value * 2)
  return <button onClick={() => count.value++}>{count.value} (doubled: {doubled.value})</button>
}
```

---

### vs Vue + Nuxt

Vue's `ref()` and `reactive()` are conceptually similar to Fast's `state()` and `store()`. Vue pioneered the reactive-object approach that Fast builds on.

The differences: Fast uses TypeScript JSX instead of Vue's Single File Component format, runs on Bun instead of Node, and includes database/auth/real-time in the core package.

| | Vue + Nuxt | Fast |
|---|---|---|
| Reactive value | `ref()` | `state()` |
| Reactive object | `reactive()` | `store()` |
| Derived value | `computed()` | `compute()` |
| Async state | External (VueQuery) | `query()` (built-in) |
| Template | `.vue` SFC format | TSX |
| Full-stack | Yes (Nuxt) | Yes |
| Database | External | Built-in |
| Auth | External | Built-in |
| Runtime | Node.js | Bun |
| Dev studio | Nuxt DevTools | Fast Studio |

---

### Feature Matrix

| Feature | React 18 + Next | React 19 + Compiler + Next | SolidJS | Svelte + SvelteKit | Vue + Nuxt | Fast |
|---|---|---|---|---|---|---|
| Fine-grained reactivity | No | No | Yes | Partial | Partial | Yes |
| No virtual DOM | No | No | Yes | Yes | No | Yes |
| Components run once | No | No | Yes | Yes | No | Yes |
| Manual memoization | Required | Not needed | Not needed | Not needed | Not needed | Not needed |
| Memoization strategy | Manual | Compiler-inserted | N/A | N/A | N/A | N/A |
| Update granularity | Component subtree | Component subtree | DOM node | DOM node | Component | DOM node |
| Built-in async state | No | No | `createResource` | No | No | `query()` |
| Built-in forms | No | No | No | No | No | `form()` |
| File-based routing | Yes (Next) | Yes (Next) | SolidStart | Yes (SvelteKit) | Yes (Nuxt) | Yes |
| Multiple render modes | Yes (Next) | Yes (Next) | Partial | Yes (SvelteKit) | Yes (Nuxt) | Yes |
| PPR | Yes (Next) | Yes (Next) | No | No | No | Yes |
| Built-in database | No | No | No | No | No | Yes |
| Built-in auth | No | No | No | No | No | Yes |
| Built-in real-time | No | No | No | No | No | Yes |
| Dev studio | No | No | No | No | Partial | Yes |
| TypeScript-first | Yes | Yes | Yes | Partial | Yes | Yes |
| Bun runtime | Partial | Partial | No | No | No | Yes |

---

*Fast is in active development. The V1 scope covers everything documented here. See `PRODUCT.md` for the complete product vision including V2 roadmap items.*
