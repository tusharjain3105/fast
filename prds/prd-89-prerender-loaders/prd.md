# PRD - PRD-89: Prerendered loader pages, and loaders that return a query

**Type:** feature
**Services:** `@fast/core` (router, query, SSR), `@fast/cli` (build, ISR), docs, `apps/starters/blog`
**Depends on:** PRD-74 (`loader`), PRD-88 (`./$types`). Related: PRD-80 (fresh data after a change)
**Approved:** 2026-10-11, direction only, from the PRD-74 review. Task 1 is a design for approval.

## Overview

PRD-74 refuses `loader` with `renderMode` static, ISR or PPR, because a
URL-keyed cache would share one visitor's data. The review asked how
prerendering works, and added: instead of waiting for the loader to finish and
then handing its data to the component, the loader should return a query
object.

## Functional requirements

**FR1 Prerender with `entries()`.** A page with `renderMode = "static"` and a
`loader` runs the loader at build time once per param set that `entries()`
returns, and writes one HTML file and one data file per entry. A page without
params needs no `entries()`. A param route without `entries()` is a build
error that names the file.

```tsx
export const renderMode = "static";
export async function entries() {
  return (await allUsers()).map((u) => ({ id: u.id }));
}
export async function loader({ params }: LoaderArgs) {
  return { user: await findUser(params.id) };
}
```

**FR2 ISR and PPR.** ISR re-runs the loader for that entry on revalidate. PPR
prerenders the shell from the build-time loader and streams the dynamic parts.
A loader that reads `request`, cookies or `locals` under static or ISR is a
build error: its output would differ per visitor.

**FR3 A loader may return a query.** The page renders without waiting for the
loader; `data` is a query (`data.value`, `loading`, `error`, `refetch()`), so
the component shows its own loading state on client navigation:

```tsx
export function loader({ params }: LoaderArgs) {
  return query(() => findUser(params.id));
}
export default function User({ data }: PageProps<typeof loader>) {
  return <Show when={data.value}>{(u) => <h1>{u.name}</h1>}</Show>;
}
```

- Server render: the query is awaited before the HTML is sent by default (SEO
  and no flash), and its value is serialized for hydration like today.
- Client navigation: the page mounts at once with `loading` true.
- A loader that returns plain data keeps today's behaviour.
- `refetch()` and PRD-80's invalidation re-run the same loader.

## Testing

- Build tests: one HTML and data file per entry; missing `entries()` and
  request-reading loaders refused with the file named.
- ISR: revalidate re-runs the loader for one entry only.
- Unit and e2e: a query loader renders a loading state on navigation, full
  data in server HTML, and refetches.
- `verify:scaffold` for the blog starter.

## Out of scope

- Per-user caching of loader output.
