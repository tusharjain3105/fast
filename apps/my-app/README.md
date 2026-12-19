# my-app

A [Fast](https://github.com/tusharjain3105/fast) app.

## Develop

```bash
bun run dev
```

- App: http://localhost:3000
- Fast Studio: http://localhost:3000/__studio

Any other Fast command runs as `bunx fast <command>`, for example `bunx fast db:rollback`.

## Types

Each route imports its own types from `./$types` (`Ctx`, `LoaderArgs`, `PageProps`), generated into `.fast/` with `.fast/routes.d.ts`. `bun run dev` and `bun run build` keep them current; in a fresh checkout or a CI job, write them before type-checking:

```bash
bun run types        # writes .fast/routes.d.ts and ./$types
bunx tsc --noEmit
```

## Installable app

The `app` block in `fast.config.ts` serves `/manifest.webmanifest` and puts the theme color and icon tags on every page, so the app can be added to a home screen. The icons in `public/` (`icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) are a neutral placeholder: replace them with your own at the same sizes.

## Database

```bash
bun run db:migrate   # apply migrations
bun run db:seed      # seed data
```

`/todos` reads and writes the database through server functions in `server/todos.server.ts`. Explore the schema and run queries in Studio's Database panel.

## Styling

Tailwind v4 with a shadcn-inspired theme. Reusable UI lives in `routes/_ui/`.

Icons come from [Lucide](https://lucide.dev/icons): `import { Zap } from "~icons/lucide"` compiles to an inline SVG that follows `currentColor`. Any other [Iconify set](https://icon-sets.iconify.design) works after `bun add -d @iconify-json/<set>`. `bun run types` (and `bun run dev` and `bun run build`) write their types to `.fast/icons.d.ts`.

## SEO

Every page carries a meta description, a canonical link and Open Graph tags, and the app serves `/sitemap.xml` and `/robots.txt`. Before you ship, set `server.origin` and `seo.description` in `fast.config.ts` and replace `public/og.png`; `bun run build` warns until you do. A page sets its own with `export const description` and `export const image`.

## Deploy

`Dockerfile` builds the app on the official Bun image and runs `fast start` as a non-root user. Its health check polls `/healthz` (`server.health` in `fast.config.ts`), which answers 503 once the server is shutting down. Run `bun install` first: the image installs from `bun.lock`.

```bash
docker build -t my-app .
docker run -p 3000:3000 --env-file .env -v my-app-data:/app/data my-app
```

Environment variables are passed at `docker run`, never built in: `.dockerignore` keeps `.env` out of the image.

The database lives at `/app/data/app.db` in the container, on the `my-app-data` volume. Migrate once before the first start: `docker run --rm -v my-app-data:/app/data my-app bun node_modules/.bin/fast db:migrate`.
