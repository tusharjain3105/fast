# sample

A [Fast](https://github.com/tusharjain3105/fast) app.

## Develop

```bash
bun run dev
```

- App: http://localhost:3000
- Fast Studio: http://localhost:3000/__studio

Any other Fast command runs as `bunx fast <command>`, for example `bunx fast db:rollback`.

## Database

```bash
bun run db:migrate   # apply migrations
bun run db:seed      # seed data
```

`/todos` reads and writes the database through server functions in `server/todos.server.ts`. Explore the schema and run queries in Studio's Database panel.

## Styling

Tailwind v4 with a shadcn-inspired theme. Reusable UI lives in `routes/_ui/`.
