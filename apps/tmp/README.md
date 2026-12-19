# tmp

A [Fast](https://github.com/tusharjain3105/fast) app.

## Develop

```bash
bun run dev
```

- App: http://localhost:3000
- Fast Studio: http://localhost:3000/__studio

Any other Fast command runs as `bunx fast <command>`, for example `bunx fast db:rollback`.

## Styling

Tailwind v4 with a shadcn-inspired theme. Reusable UI lives in `routes/_ui/`.

Icons come from [Lucide](https://lucide.dev/icons): `import { Zap } from "~icons/lucide"` compiles to an inline SVG that follows `currentColor`. Any other [Iconify set](https://icon-sets.iconify.design) works after `bun add -d @iconify-json/<set>`. `bun run dev` and `bun run build` write their types to `.fast/icons.d.ts`, so run one before type-checking.
