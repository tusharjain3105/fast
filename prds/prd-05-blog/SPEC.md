# Blog Feature — Mock UI Phase

## Overview

Add a blog section to the Fast website for publishing framework updates, release notes, and technical deep-dives. This phase delivers **mock UI only** — hardcoded posts with no CMS or persistence layer.

## Routes

| Route | Description |
|-------|-------------|
| `/blog` | Post listing — grid of cards with title, excerpt, date, category tag |
| `/blog/[slug]` | Post detail — full content, metadata, back-to-blog link |

## Data Shape

```ts
interface BlogPost {
  slug: string;
  title: string;
  excerpt: string;
  date: string;          // ISO date string
  category: "release" | "deep-dive" | "announcement" | "tutorial";
  readTime: string;      // e.g. "4 min read"
  content: string[];     // Array of paragraph strings (mock body)
}
```

## Mock Posts (5)

1. **Fast v0.1 — Hello World** — announcement — initial release
2. **Fine-Grained Reactivity Explained** — deep-dive — how signals work
3. **SSR & Hydration in Fast** — deep-dive — server rendering architecture
4. **Fast v0.2 — Control Flow Components** — release — Show, For, Switch
5. **Building Forms Without Re-Renders** — tutorial — form() primitive

## UI Requirements

- **Listing page**: Responsive grid (1 col mobile, 2 col md, 3 col lg). Each card shows category badge, date, title, excerpt, and read time. Hover effect on cards.
- **Filtering**: Category pill buttons (All, Release, Deep Dive, Announcement, Tutorial). Active state highlighted. Reactive — list updates instantly.
- **Search**: Text input at top of listing page. Filters posts by title and excerpt in real-time using `state()` + `compute()`.
- **Detail page**: Centered content column (max ~720px). Post title, metadata row (date, category, read time), body paragraphs, "Back to Blog" link at top.
- **Navigation**: Add "Blog" link to the site navbar.
- **Theme**: Match existing dark theme (#020617 bg, cyan/purple accents, same typography).

## Out of Scope (Future Phases)

- CMS / markdown files / persistence
- Pagination (not needed with 5 mock posts)
- Comments
- RSS feed
- Author profiles
