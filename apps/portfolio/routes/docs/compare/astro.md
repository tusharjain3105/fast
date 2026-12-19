---
title: "Fast compared with Astro"
---

# Fast compared with Astro

Astro and Fast optimise for opposite defaults, which makes the comparison unusually clean.

## The core difference

Astro's default is zero JavaScript. Fast's default is a hydrated page.

An Astro page renders to HTML on the server and ships no client code unless you mark a component as an island with `client:load`, `client:idle`, `client:visible`, `client:media` or `client:only`. Interactivity is opt-in, per component.

A Fast page renders on the server and hydrates in full, so every component is live from the moment the bundle loads.

```astro
---
// Astro: this runs on the server, always. Zero JS by default.
const riffs = await db.select().from(riffsTable);
---
<ul>{riffs.map((r) => <li>{r.body}</li>)}</ul>
<ReactionBar client:visible riffId={riffs[0].id} />
```

```tsx
// Fast: server-rendered, then hydrated in full
export default function Feed() {
  const riffs = query(() => loadFeed(), { key: "feed" });
  return <For each={compute(() => riffs.data.value ?? [])}>{(r) => <RiffCard riff={r} />}</For>;
}
```

## Feature by feature

|                            | Fast                                                                          | Astro                                                 |
| -------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------- |
| Default JavaScript         | The full page bundle                                                          | None                                                  |
| Interactivity              | Everywhere, always                                                            | Per island, opt-in                                    |
| Navigation                 | Client-side by default                                                        | Full page loads by default; View Transitions optional |
| Layout state across routes | Preserved                                                                     | Lost on navigation, unless persisted explicitly       |
| Component model            | One, Fast's own                                                               | `.astro` for static, any framework for islands        |
| Islands sharing state      | Not applicable, one tree                                                      | Not directly; nanostores is the recommended bridge    |
| Routing                    | `routes/`, exports classify                                                   | `src/pages/`, file type classifies                    |
| Page and API at one URL    | Yes                                                                           | No                                                    |
| Content collections        | No                                                                            | Yes, typed and schema-validated                       |
| Markdown / MDX             | No first-class support                                                        | First-class, a core strength                          |
| Database                   | `createDb` on `bun:sqlite`, CLI migrations, Studio panel; any ORM is your own | Astro DB (libSQL), or your own                        |
| Auth                       | Bundled                                                                       | Bring your own                                        |
| WebSockets                 | Built in                                                                      | Not built in                                          |
| SSE                        | `sse()` with heartbeat and replay                                             | An endpoint returning a stream, hand-rolled           |
| Cache                      | `@fast/cache`                                                                 | None built in                                         |
| Static export              | `buildStaticPages`                                                            | The default output mode                               |
| Server islands             | `<Dynamic>`                                                                   | Server islands, the same idea                         |
| Runtime                    | Bun only                                                                      | Node, Deno, edge, via adapters                        |
| Ecosystem                  | Small                                                                         | Large, Vite plugins plus Astro integrations           |

## Where Astro is ahead

**Content sites, decisively.** Content collections give you typed frontmatter, schema validation and a query API for Markdown, and MDX is a first-class citizen. A documentation site or a blog in Astro is less code and faster than the same site in Fast, and it is not close.

**Zero JavaScript is a real number, not a marketing one.** A marketing page in Astro can ship literally no client bundle. The Fast equivalent ships the framework.

**Deployment targets.** Adapters for Node, Deno, Cloudflare, Vercel, Netlify and more. Fast requires Bun.

**Framework freedom.** Islands can be React, Vue, Svelte, Solid or Preact, mixed in one project. That matters for migration and for reusing an existing component library.

**Vite.** Years of plugins work out of the box.

**No hydration mismatch class of bug.** Islands hydrate independently with their own serialised props, so there is no global id ordering to get wrong. Fast's positional binding makes a mismatch silent and page-wide.

## Where Fast is ahead

**Applications, decisively.** The moment most of the page is interactive, Astro's model stops helping: you are marking nearly everything as an island, islands cannot share reactive state directly, and you reach for nanostores to glue them together. Fast is one tree with one state model.

**Preserved layout state.** A Fast layout survives navigation, so an open menu stays open and a scrolled sidebar stays scrolled with no code. Astro's default full page load discards it.

**Real-time.** WebSockets as a route type, SSE with heartbeats and `Last-Event-ID` replay, and a reconnecting client. Astro has none of this built in.

**Full-stack batteries.** Auth with UI components, sessions, a cache with two backends, database migrations and a GUI. Astro DB covers part of the database story and leaves the rest to you.

**Page and API from one file.** Astro decides page-versus-endpoint by file type, so the two cannot share.

**Fine-grained updates within a component.** Inside an island, Astro's update cost is whatever that island's framework charges, which for a React island is a re-render.

## Choosing

Choose Astro for content: documentation, marketing, blogs, anything where most of the page is text and interactivity is a few widgets. Choose it also when you need broad deployment targets or want to reuse React components you already have.

Choose Fast for applications: a feed, a dashboard, an editor, anything where the page is mostly live and state is shared across it. Choose it also when real-time is a requirement rather than a feature.

A useful heuristic: count the parts of the page that update after load. If it is a handful, Astro. If it is most of them, Fast.
