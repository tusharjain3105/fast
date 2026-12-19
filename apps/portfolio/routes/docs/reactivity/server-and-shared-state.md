---
title: "Server and shared state"
---

# Server and shared state

On the server, `state()` and `store()` are constants; reactivity is the browser's. What each kind of state is on the server, where server-only shared data goes, and the off switch.

## API

### The model

On the server, `state()` and `store()` hold their declared initial value and ignore writes, wherever they were made and whoever writes them: a render, a loader, an API handler, an `rpc()` function, a socket handler, a middleware or module init. Reads return the initial value. Nothing one request does to them can be seen by another, a cached page holds only what every visitor shares, and the browser starts from the very values the server rendered, so hydration matches.

Per-request output comes from the request: `url`, loader data, `query()`, `Fast.server` and props. In the browser nothing changes: every write applies and everything that reads it updates.

| State                                                                             | On the server                                                                                                                                               | Reaches the browser                                                                                            |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `url` (`pathname`, `query`, `params`, `href`)                                     | The request's own, also across an `await` and under concurrent requests                                                                                     | The browser has its own live `url`                                                                             |
| Loader data (`data` prop)                                                         | The request's own                                                                                                                                           | Yes: serialised into the page's hydration state                                                                |
| `Fast.server` (cookies, headers, session, user, locale, fields a middleware adds) | The request's own                                                                                                                                           | No. `Fast.server` is `null` in the browser                                                                     |
| `state()`, `store()`, at module level or in a component                           | Its initial value. Writes are ignored; `fast dev` warns at each line that writes                                                                            | As the HTML it rendered. The browser makes its own, starting from the same initial value, and its writes apply |
| `state()`, `store()` with `persist: { storage: "cookie" }`                        | The request's own cookie, per request, also under concurrent requests; the initial value outside a request and in a cache fill. Writes are ignored          | The browser hydrates from the same cookie, then keeps it                                                       |
| `compute()`, at module level or in a component                                    | Evaluated at most once per request, on its first read. Nothing is kept across requests, so a module-level `compute()` over `url` is right for every request | The browser evaluates its own                                                                                  |
| `query()` exported at module level from a page file                               | Runs once per request (`fast dev` and `fast start`), with that request's `url`; the server awaits it                                                        | Yes, with a `key`: that request's result goes into the page's hydration state                                  |
| `query()` made inside a component                                                 | Started, not awaited: the server HTML shows its loading state                                                                                               | The browser fetches                                                                                            |
| Plain module variables: `let`, `Map`, arrays, caches, singletons in `lib/`        | The process: one value shared by every request                                                                                                              | Only what you render from them                                                                                 |
| A cached page (`static`, `isr`, the `ppr` shell)                                  | Until revalidated                                                                                                                                           | Yes, as served HTML                                                                                            |

### The dev warning

`fast dev` prints one warning per line that writes a `state()` or `store()` on the server. `fast start` ignores the write silently.

```text
[fast] store() written on the server: the write is ignored.
  store() member "mode" written at routes/auth/login.tsx:4:3
  On the server state() and store() keep their initial value, so one visitor's value never reaches another's page.
  For a per-request value read url, loader data or a query(); to change it, write it in the browser (an event handler, onMount).
  See https://github.com/tusharjain3105/fast/blob/main/docs/reactivity/server-and-shared-state.mdx
  Silence it with dev: { warnSharedState: false } in fast.config.ts.
```

What a store ignores is a write through the store: assignment, `delete`, array mutators, `Object.defineProperty` and `Object.setPrototypeOf`. A raw value inside it that the store does not proxy (a `Map`, a `Set`, a `Date`, a class instance) is not covered: `store.cache.set(k, v)` changes the one shared `Map` on the server. Keep such data in plain JavaScript or an external store (see "Server-only shared data").

The page still renders, with the initial value. A write that leaves the value as it was warns too: it is still a server write. An array mutation names the index it touched (`push` on `items` writes `items.3`).

| Setting                                    | Default | Behaviour                                               |
| ------------------------------------------ | ------- | ------------------------------------------------------- |
| `dev.warnSharedState` in `fast.config.ts`  | `true`  | `false` silences the warning. Writes are still ignored. |
| `server.constantState` in `fast.config.ts` | `true`  | `false` is the off switch, below.                       |

### Hydration

Server and browser start from the same initial values, so a reactive text binding or a control-flow branch differs only when something else differs: `Date`, `Math.random()`, `typeof window`, or a write the browser makes during its first render (a page that sets a store its layout reads). Then:

| Region                                | At hydration                                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reactive text                         | Replaced with the browser's value. `fast dev` warns with both values                                                                                                                                |
| `<Show>`, `<Switch>`, `{cond && ...}` | The server's branch is replaced with the browser's right after hydration. `fast dev` warns naming the server's and the browser's values. Bindings after the region still hydrate to their own nodes |

### The off switch

```ts
// fast.config.ts
export default {
  server: { constantState: false },
};
```

`constantState: false` restores process-wide mutable server state: a server write applies and is seen by every later request in the process. `fast dev` then warns, once per signal, when a server render writes a `state()` or `store()` made outside any render, naming the line that made it and the line that wrote it. `compute()` stays per request, and a write runs it again on its next read in that request; `query()` stays per request either way. Use it only to migrate an app that relies on server writes, and see "Why" for what it costs.

## Why

A module runs once per process. In the browser that process is one tab used by one person, so module-level state is a convenient home for state the whole app shares. On the server the process answers every request from every visitor, so a writable module-level `state()` is one value they all share. That gave four ways for one visitor's value to reach another:

1. **Read before write.** A render that read module state before writing it, or a page that only read it, showed whatever the last request left there.
2. **Writes across an `await`.** A loader that wrote module state, awaited, and read it back got whatever a concurrent request wrote in between.
3. **Computes that kept their first value.** A module-level `compute()` was evaluated on its first server read and kept that value for the life of the process.
4. **Caches.** A `static`, `isr` or `ppr` fill that printed module state cached one visitor's value for everyone, and module state is not a request read, so the BYPASS rule did not see it.

And the browser, starting from different values than the server rendered, replaced text a moment after the page appeared and kept a `<Show>` branch it would not have rendered.

Making server state constant closes all four at once and makes hydration match by construction. Nothing per request was ever meant to live in a module-level signal, and a signal made inside a component is new for every render anyway, so the only writes the model drops are the ones that were either leaking or about to be thrown away. `compute()` and `query()` are evaluation, not state, so they run per request instead.

Reads cost what they did. A server write is a no-op behind one check.

## How to use

### Per-request values

**1. Read `url`, directly or in a `compute()`.** `url` is per request on the server and live in the browser, and a `compute()` over it is per request too, at module level or in the component:

```ts
// stores/auth.store.ts
import { compute, url } from "@fast/core";

export const authMode = compute(() => (url.pathname.endsWith("/login") ? "login" : "signup"));
```

**2. Read loader data.** Anything per user or per request comes from the loader, which runs per request and hands its result to the page as `data`:

```tsx
export async function loader({ request }: LoaderArgs) {
  return { items: await cartFor(request) };
}

export default function Cart({ data }: PageProps<typeof loader>) {
  return <CartList items={data.items} />;
}
```

Loader data is serialised into the page, so the browser gets exactly what the server rendered. Keep secrets out of it.

**3. Use a `query()`.** A module-level one runs per request with that request's `url`; give it a `key` so the browser adopts the result.

**4. Write in the browser.** Event handlers and `onMount` never run on the server:

```tsx
import { theme } from "../stores/theme.store";

<button onClick={() => (theme.value = theme.value === "light" ? "dark" : "light")}>
  {theme.value}
</button>;
```

**5. Persist it in a cookie.** A value the visitor chooses and the first paint shows, such as a theme,
is per request when it is [persisted](/docs/reactivity/state#persisting) with `storage: "cookie"`: the server reads
that request's cookie and renders its value, and the browser hydrates with it. `"local"` and
`"session"` storage the server cannot read: it renders the initial value and the browser applies the
stored one after hydration.

```ts
// stores/theme.store.ts
export const theme = state<"light" | "dark">("light", {
  persist: { key: "theme", storage: "cookie" },
});
```

### Server-only shared data

Rate limits, presence, counters, in-memory caches: data the server shares across requests on purpose is not reactive state. Keep it in plain JavaScript (a `Map`, a variable in a `lib/` module) for one process, or in an external store (Redis, a KV, the database) when there is more than one process or it must survive a restart:

```ts
// lib/rate-limit.ts
const hits = new Map<string, number>();

export function allow(ip: string): boolean {
  const n = (hits.get(ip) ?? 0) + 1;
  hits.set(ip, n);
  return n <= 100;
}
```

Such a value is shared by every request, so never put one visitor's data in it unless it is keyed by that visitor, and render it only on `ssr` pages.

### Caching

A cached page is filled by one request and served to everyone. Server state cannot poison it, because a fill only sees initial values. The BYPASS rule in [ISR, PPR and static](/docs/rendering/isr-ppr-static) refuses to cache a fill that read cookies, headers, the session or any `Fast.server` field. It does not see a plain module `Map`, so keep those off cached pages.

### Checklist before you ship

- `fast dev` printed no "written on the server" warning. Each one is a value the server HTML does not show.
- No page writes, during its render, a store its layout reads: derive the value from `url` instead (the auth example below).
- No `static`, `isr` or `ppr` page renders a module `Map` or variable that differs by visitor.
- Run the app with `fast build && fast start` and compare the server HTML (view source) with what the browser shows.

## Compared with

|                                                          | Fast                                                | Next.js (React)                                                                    | Astro                                                                     | TanStack Start                          |
| -------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------- |
| Module-level state on the server                         | Constant: writes are ignored                        | One value per process, shared by every request (a module variable, Zustand, Redux) | One value per process (a module variable, a nanostore)                    | One value per process                   |
| Per-request state                                        | `url`, loader data, `query()`, `Fast.server`, props | `useState`, request-scoped context, server components' props                       | `Astro.locals`, component props                                           | Loader data, `useState`, router context |
| Warns on a server write                                  | Yes, in `fast dev`, per write site                  | No                                                                                 | No                                                                        | No                                      |
| Corrects a control-flow branch that differs at hydration | Yes, with a dev warning                             | Reports a hydration error and client-renders the mismatched tree                   | Static markup is not hydrated; each island hydrates as its framework does | As React                                |

The hazard is the same in every server-rendering framework: a module is shared by every request. React's hooks make it harder to reach by accident, because `useState` only exists inside a component, so React apps meet it through global stores. Fast's `state()` works anywhere, which is what makes module-level state convenient in the browser, and is why Fast makes it constant on the server rather than leave it to rules.

## Examples

### The auth pages

The reported app: each page writes a module store during its render, and the layout reads a `compute()` over it.

```ts
// stores/auth.store.ts
export const authStore = store({ mode: null as "login" | "signup" | null });
export const authPreset = compute(() =>
  authStore.mode === "login" ? loginPreset : authStore.mode === "signup" ? signupPreset : null,
);
```

```tsx
// routes/auth/login.tsx
export default function Login() {
  authStore.mode = "login"; // fast dev warns here: ignored on the server
  return <LoginForm />;
}

// routes/auth/_layout.tsx
<Show when={!!authPreset}>
  <h1>{authPreset?.value?.heading}</h1>
</Show>;
```

On the server the write is ignored, so `authStore.mode` is `null`, `authPreset` is `null` and the server HTML has no heading, for every visitor. In the browser the page's write applies, the `<Show>` branch differs from the server's, and hydration adds the heading a moment after the page appears, with a dev warning.

The mode is a function of the URL, so it needs no state:

```ts
// stores/auth.store.ts
import { compute, url } from "@fast/core";

const presets = {
  login: { heading: "Log in to your account", switchTo: "/signup" },
  signup: { heading: "Create a new account", switchTo: "/login" },
};

export const authMode = compute(() => (url.pathname.endsWith("/login") ? "login" : "signup"));
export const authPreset = compute(() => presets[authMode.value]);
```

```tsx
// routes/auth/_layout.tsx
import type { LayoutProps } from "@fast/core";

import { authPreset } from "../../stores/auth.store";

export default function AuthLayout({ children }: LayoutProps) {
  return (
    <div>
      <h1>{authPreset.value.heading}</h1>
      {children}
      <a href={authPreset.value.switchTo}>Switch</a>
    </div>
  );
}
```

The server HTML is right for every request, the browser has nothing to correct, and the heading follows client navigation between the two pages.

### A form model

Made in the component, it renders its initial value on the server and takes the visitor's input in the browser:

```tsx
export default function Contact() {
  const form = store({ name: "", sent: false });
  return <input bind:value={form.name} />;
}
```

A default that depends on the request goes in the initial value, not in a write: `store({ name: data.name })`.

### A shared cart badge that only the browser writes

```ts
// stores/cart.store.ts
export const cartCount = state(0);

// components/add-to-cart.tsx
<button onClick={() => cartCount.value++}>Add</button>
```

### Tests that pin this page

- `packages/core/tests/ssr/server-constant-state.test.ts`: writes ignored in every scope, nested and array writes, the dev warning, the off switch.
- `packages/core/tests/ssr/server-state-lifetime.test.ts`: `url`, `compute()` and module-level `query()` per request under concurrency.
- `packages/core/tests/ssr/hydrate-server-mismatch.test.ts`: text and control-flow branches the browser corrects at hydration.
- `tests/e2e/server-state.spec.ts` (`fast dev`) and `tests/e2e-prod/server-state.spec.ts` (`fast start`): module lifetimes, loader and API handler writes, a cached page, and the auth pages with a frame recorder.
