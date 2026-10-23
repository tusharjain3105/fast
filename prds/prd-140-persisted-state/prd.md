# PRD - PRD-140: `state()` and `store()` can persist across reloads, with no hydration mismatch

**Type:** feature
**Services:** `@fast/core` (reactivity), `@fast/cli` (request cookies for SSR), docs
**Depends on:** PRD-117 (server state is a constant), PRD-77 task 1 (per-render isolation)
**Approved:** 2026-10-23 (user: "a", a `persist` option on `state()` and `store()` with localStorage, sessionStorage and cookie, cross-tab sync, version and migrate, opt-in). Rows marked *PM* were decided by the PM on that answer and are open to review.

## Overview

`state()` and `store()` are memory only: `StateOptions` holds just `readonly`
(`packages/core/src/reactivity/state.ts`). The docs bridge to storage by hand
(`docs/reactivity/state.mdx`: `theme.subscribe((next) => localStorage.setItem("theme", next))`), which
has two problems the framework has to solve:

- The value is not restored on load; every app writes its own read-back.
- The server cannot read `localStorage`. It renders the default (`"light"`), the client restores
  `"dark"`, and the page flashes or hydration mismatches. The fix for values the first paint depends
  on (theme, locale) is a cookie the server can read, and only the framework sees both the request and
  the render.

`searchParam()` already persists to the URL and `@fast/session` keeps server sessions; nothing keeps
client state across reloads or tabs.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| API | A `persist` option on `state()` and `store()`: a string key (`localStorage`), or `{ key, storage, version, migrate }` (user, 2026-10-23: a) | A separate `persisted()` primitive; a docs recipe |
| Storage | `"local"` (default), `"session"` or `"cookie"` (user: a) | localStorage only |
| First paint, local and session | The server renders the initial value; the client hydrates with it, then applies the stored value right after hydration, so the DOM never mismatches. The docs say this can flip visibly and to use `"cookie"` for values the first paint shows (*PM*) | Apply before hydration (mismatch) |
| First paint, cookie | The server reads the request's cookie and renders the stored value, per request: like `searchParam()` reading the request URL, never a process-wide value (PRD-117). The client hydrates with the same value (*PM*) | |
| Cookie attributes | `Path=/`, `SameSite=Lax`, `Secure` on https, `Max-Age` one year, not `HttpOnly` (the browser writes it). Values over 4 KB are refused with a dev error. Docs: cookies are sent with every request and are not for secrets (*PM*) | Configurable attributes (later, if asked) |
| Format | JSON, wrapped with a version: `{ v, data }`. A value that fails to parse, or a version with no `migrate`, reads as the initial value and is overwritten on the next write (*PM*) | Raw values |
| Shape changes | `version` (number, default 1) and `migrate(old, fromVersion)` returning the new value (user: a) | |
| Cross-tab | A write in one tab updates the same key in other open tabs: the `storage` event for local, `BroadcastChannel` for cookie; session storage is per tab by definition (user: a) | No sync |
| `store()` | The whole store persists as one JSON value; a write to any path schedules one save per tick (*PM*) | Per-path keys; a `pick` list (later) |
| Writes | Saved after the write, coalesced per tick; storage that throws (quota, private mode) logs once in dev and keeps working in memory (*PM*) | |
| Server writes | Ignored, as for any state on the server (PRD-117) | |
| Keys | Prefixed `fast:` in storage to avoid clashing with other scripts; a dev error when two persisted states in one app use the same key (*PM*) | Raw keys |
| Off switch | Opt-in per state: no `persist`, no change | |

## The shape

```ts
// Theme the server can render: no flash.
export const theme = state<"light" | "dark">("light", { persist: { key: "theme", storage: "cookie" } });

// A draft that survives reloads: localStorage, restored after hydration.
export const draft = store({ title: "", body: "" }, { persist: "post-draft" });

// The shape changed in version 2.
export const prefs = store(
  { density: "comfortable" as "comfortable" | "compact" },
  {
    persist: {
      key: "prefs",
      version: 2,
      migrate: (old, from) => (from === 1 ? { density: old.compact ? "compact" : "comfortable" } : old),
    },
  },
);
```

## Functional requirements

**FR1 Restore and save.** A persisted `state()` or `store()` restores its value on load and saves after
each write (one save per tick), for `local` and `session`; with neither the storage nor the key present
it holds its initial value.

**FR2 No mismatch.** For `local` and `session`, the server renders the initial value and the client
applies the stored one right after hydration, with no hydration warning. For `cookie`, the server
renders the request's stored value, per request, and the client hydrates with it: no flash, and two
overlapping requests with different cookies render their own values.

**FR3 Versions.** `version` and `migrate` upgrade an old stored value once and save it; bad JSON or a
missing `migrate` falls back to the initial value.

**FR4 Tabs.** A write in one tab updates the same persisted key in another open tab, for `local` and
`cookie`.

**FR5 Safety and off switch.** Without `persist` nothing changes (existing tests unchanged). Storage
errors never break the app. Cookie values over 4 KB and duplicate keys are dev errors. Server writes
are ignored with the PRD-117 warning.

## Testing

- Unit: restore, save coalescing, store whole-object persistence, version and migrate, bad JSON,
  throwing storage, duplicate key, 4 KB cookie limit, SSR ignores writes.
- SSR: cookie mode renders the request's value; two overlapping requests with different cookies
  (PRD-77 task 1's harness); local mode renders the initial value.
- e2e (dev and prod): reload keeps a `local` value with no hydration warning; a `cookie` theme renders
  dark on first paint with no flash; two pages in one context sync across tabs.

## Migration

- `docs/reactivity/state.mdx` and `store.mdx`: a "Persisting" section replacing the manual
  `localStorage` bridge; when to choose cookie.
- `docs/reactivity/server-and-shared-state.mdx`: cookie-persisted state is per request on the server.
- create-fast: if the UI option ships a theme toggle, it uses `storage: "cookie"` (`sync-create-fast`).

## Out of scope

- IndexedDB and async storage adapters.
- Persisting only some paths of a store (`pick`).
- Encrypting or signing stored values; server-side persistence (that is `@fast/session`).
