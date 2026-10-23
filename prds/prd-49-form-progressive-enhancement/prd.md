# PRD - PRD-49: A `form()` submits, validates and shows its errors with JavaScript off

**Type:** feature
**Services:** `@fast/core` (`form()`, rendering), `@fast/cli` (POST handling), `@fast/compiler` (`bind:` names), docs
**Depends on:** PRD-47 server functions (done), PRD-78 request boundary (CSRF token for form posts)
**Approved:** 2026-10-23 (user: write PRD-49 and queue it after PRD-78; then "a,a,a,a": server function action, `<Form of>`, 303 redirect, every render mode)

## Overview

`form()` submits through JavaScript only: the docs show `<form onSubmit={(e) => { e.preventDefault(); signup.submit(); }}>`
and `onSubmit` calls `post(...)` (`docs/reactivity/form.mdx`). With JavaScript off, failed to load, or
broken by an extension, the form does nothing. `docs/README.md` lists it as a known gap ("No
progressive enhancement for forms") and `docs/reactivity/form.mdx` calls it "the honest weakness"
against Next.js Server Actions and Astro. The gap-closure roadmap sketched PRD-49 (`ROADMAP-gap-closure.md`,
"PRD-49 Form progressive enhancement"); this is that PRD. Pages already render without JavaScript and
links work (`export const hydrate = false`, real `<a href>`); forms are the missing piece.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Submit target | `form({ ..., action: saveSignup })`, where `saveSignup` is an `rpc()` server function (PRD-47) taking the form's values. One function serves both paths: called over `/__fast/rpc` with JavaScript, called directly by the server for a no-JS post. Types flow from the form's fields to the function | `export function POST` in the route; `onSubmit` only (today) |
| Markup | `<Form of={signup}>` renders `<form method="post" action="<this page's URL>">` with hidden inputs for the action id and the PRD-78 CSRF token, and with JavaScript intercepts submit and runs the client path. `bind:value={signup.handle}` also renders `name="handle"` (nested paths `address.city`, arrays `tags.0`) | Spread props `{...signup.formProps}`; the user writes `<form>` by hand |
| No-JS post | the server matches the hidden action id, decodes the posted fields into the form's shape (numbers and booleans by the field's initial value type; checkbox present means `true`), runs the same synchronous validators the client runs, and: invalid, re-renders the page with the posted values and each field's error in place, status 422; valid, calls the action | Validate only in the action |
| After success, no JS | a `303` redirect (post, redirect, get) to the form's `redirect` option, or to the same page, so a reload never re-posts | Re-render with a success state |
| Action errors | an `Error` thrown by the action re-renders the page with `submitError` set to its message, status 400 (with JavaScript, as today: `submitError` on the client) | A generic error page |
| With JavaScript | Unchanged behaviour: client validation, `submitting`, `submitError`; `submit()` calls the action over RPC when one is given, else `onSubmit` | |
| CSRF | The token from PRD-78, rendered by `<Form>`, checked before decoding; PRD-49 ships after PRD-78 | Origin check only |
| Render modes | works on `ssr` and `client` pages. On `static`, `isr` and `ppr` pages the post is handled and answered by a fresh render, never cached | ssr only |
| Off switch | Opt-in: a form without `action` and without `<Form>` behaves as today | |

## The shape

```ts
// server/signup.server.ts
export const createAccount = rpc(async (values: { handle: string; email: string }) => {
  await db.insert(users).values(values);
});
```

```tsx
// routes/signup.tsx
const signup = form({
  fields: {
    handle: { value: "", validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null) },
    email: { value: "", validate: (v: string) => (v.includes("@") ? null : "That is not an email address.") },
  },
  action: createAccount,
  redirect: "/welcome",
});

<Form of={signup}>
  <input bind:value={signup.handle} />   {/* renders name="handle" */}
  <Show when={signup.handle.error !== null}><p className="error">{signup.handle.error}</p></Show>
  <button>Create account</button>
</Form>
```

## Functional requirements

**FR1 Names and markup.** `<Form of>` renders a real `<form method="post" action>` with the action id
and the CSRF token as hidden inputs; every `bind:` on a form field renders its `name`, nested and array
paths included.

**FR2 No-JS submit.** With JavaScript disabled in a real browser, submitting a valid form calls the
action once and lands on the redirect target with a `303`; reloading does not re-post.

**FR3 No-JS errors.** An invalid post re-renders the page with the posted values kept and each error
shown where the client would show it (`422`); an action that throws shows `submitError` (`400`).

**FR4 Same behaviour with JavaScript.** With JavaScript, the form validates on the client and calls
the same action over RPC; no full page load; existing `form()` tests unchanged.

**FR5 Boundary.** A post with a missing or wrong CSRF token, an unknown action id, or a body over the
PRD-78 limit is refused before the action runs; a cached page's post is answered fresh.

## Testing

- Unit: name paths, decoding by field type, server-side validation result, action id lookup.
- CLI: no-JS post valid (303), invalid (422 with values and errors in the HTML), action error (400), bad token, unknown id, oversized body.
- e2e (dev and prod, `javaScriptEnabled: false` and enabled): signup with an error, then success and redirect; reload after success does not re-post.

## Migration

- `docs/reactivity/form.mdx`: progressive enhancement section; "Compared with" row and the "honest weakness" paragraph.
- `docs/server/server-functions.mdx`: a server function as a form action.
- `docs/README.md` known gaps: remove the two form lines.
- `apps/starters/blog` and create-fast templates: forms use `<Form>` and an action (`sync-create-fast`).
- `ROADMAP-gap-closure.md`: point the PRD-49 section here.

## Out of scope

- File uploads (multipart `File` fields).
- Async validators on the server path beyond what the action itself checks.
- Optimistic UI.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-10-23 | "Do we support no javascript mode?" | Pages and links already work without JavaScript; forms are the gap. Write PRD-49, queue after PRD-78 (user: a) | This PRD |
| 2026-10-23 | Four design questions | Server function action, `<Form of>`, 303 redirect, every render mode (user: a,a,a,a) | Decisions |
