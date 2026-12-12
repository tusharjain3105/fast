// The blank app create-fast scaffolds, as a function: `bun create fast` and Fast Studio's build
// (PRD-154) both call it, so an app made either way is the same app.

import { existsSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { releasesDir } from "./deploy-files";
import { envExampleSource, envSource } from "./env-files";
import {
  deployFiles,
  type NavLink,
  navLinks,
  SEO_REMOVES,
  TEMPLATES_DIR,
  withHealth,
  withNavLinks,
  withSeoBlock,
  withTitles,
} from "./generators";
import { pinFastDeps } from "./manifest";
import type { Release } from "./releases";

export interface BlankOptions {
  targetDir: string;
  /** The package name; also the title unless `title` is given. */
  name: string;
  /** The app's display name in config and pages, when it differs from `name`. */
  title?: string;
  useTailwind: boolean;
  useDb: boolean;
  useAuth: boolean;
  useSeo: boolean;
  useDeploy: boolean;
  /** The local release to pin @fast/* to; null for workspace:* inside the Fast repo. */
  release: Release | null;
}

/** Copies the base template and the chosen overlays into `targetDir`, which must exist. */
export async function scaffoldBlank(o: BlankOptions): Promise<void> {
  await cp(join(TEMPLATES_DIR, "base"), o.targetDir, { recursive: true });
  // Written here, not shipped as a template file: package packers drop a .gitignore.
  // .fast holds build output, flows.db and the dev mail catcher's messages.
  await writeFile(
    join(o.targetDir, ".gitignore"),
    ["node_modules", "dist", ".fast", ".env", "*.db", "*.db-*", ""].join("\n"),
  );

  // Overlays — copied over the base (overwrite where files collide).
  // Each feature has a plain variant and, where it renders UI, a tailwind one
  // copied over it.
  const overlays: string[] = [];
  if (o.useTailwind) overlays.push("tailwind");
  if (o.useDb) overlays.push("db", ...(o.useTailwind ? ["db-tailwind"] : []));
  if (o.useAuth) overlays.push("auth", ...(o.useTailwind ? ["auth-tailwind"] : []));
  for (const overlay of overlays) {
    await cp(join(TEMPLATES_DIR, overlay), o.targetDir, { recursive: true });
  }
  await writeNavLinks(
    join(o.targetDir, "routes", "_layout.tsx"),
    navLinks({ useDb: o.useDb, useAuth: o.useAuth }),
    {
      useTailwind: o.useTailwind,
    },
  );
  await writeTitles(o.targetDir, o.title ?? o.name);
  if (o.useSeo) await writeSeo(o.targetDir, o.title ?? o.name);
  if (o.useDeploy) await writeDeploy(o.targetDir, o.name, { useDb: o.useDb, release: o.release });

  // package.json — name, workspace deps, scripts, and feature devDeps.
  const pkgPath = join(o.targetDir, "package.json");
  const pkg = JSON.parse(await Bun.file(pkgPath).text());
  pkg.name = o.name;
  if (o.useAuth) {
    pkg.dependencies["@fast/auth"] = "workspace:*";
    pkg.dependencies["@fast/session"] = "workspace:*";
  }
  const pinned = pinFastDeps(pkg, o.release);
  pkg.dependencies = pinned.dependencies;
  pkg.devDependencies = pinned.devDependencies;
  if (pinned.overrides !== undefined) pkg.overrides = pinned.overrides;
  // Scripts, because `fast` is not on PATH inside a project: every command the
  // next steps and README mention has to run as `bun run <name>`.
  pkg.scripts = {
    ...pkg.scripts,
    dev: "fast dev",
    build: "fast build",
    start: "fast start",
    ...(o.useDb
      ? {
          "db:migrate": "fast db:migrate",
          "db:new": "fast db:new",
          "db:push": "fast db:push",
          "db:seed": "fast db:seed",
        }
      : {}),
    ...(o.release !== null ? { upgrade: "fast upgrade" } : {}),
  };

  if (o.useTailwind) {
    pkg.devDependencies = {
      ...pkg.devDependencies,
      "@tailwindcss/postcss": "^4.2.1",
      // PRD-131: icons for the UI kit, compiled to inline SVG (`~icons/lucide`).
      "@iconify-json/lucide": "^1.2.146",
      postcss: "^8.5.8",
      tailwindcss: "^4.2.1",
    };
  }
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  // Extras
  // PRD-129: typed environment variables, and their .env.example.
  await writeFile(join(o.targetDir, "env.ts"), envSource({ useDb: o.useDb, useAuth: o.useAuth }));
  await writeFile(
    join(o.targetDir, ".env.example"),
    envExampleSource({ useDb: o.useDb, useAuth: o.useAuth }),
  );
  await writeFile(
    join(o.targetDir, "README.md"),
    readme(o.name, {
      useTailwind: o.useTailwind,
      useDb: o.useDb,
      useAuth: o.useAuth,
      useSeo: o.useSeo,
      useDeploy: o.useDeploy,
      fromRelease: o.release !== null,
      release: o.release,
    }),
  );
}

/**
 * The choices Fast Studio starts from: `bun create fast --studio` writes this before onboarding,
 * and Studio's Build it writes the app again with the plan's own choices (PRD-154).
 */
export const STUDIO_BASE = {
  useTailwind: true,
  useDb: false,
  useAuth: false,
  useSeo: true,
  useDeploy: true,
} as const;

/**
 * The subject of the one commit `bun create fast --studio` makes. Fast Studio reads an app whose
 * only commit is this, with nothing changed since, as not built yet, and shows onboarding.
 */
export const STUDIO_BASE_COMMIT = "New Fast app, ready for Studio";

/** The blank app plus the `check` script every Studio build step runs. */
export async function scaffoldStudioApp(o: BlankOptions): Promise<void> {
  await scaffoldBlank(o);
  const pkgPath = join(o.targetDir, "package.json");
  const pkg = JSON.parse(await Bun.file(pkgPath).text()) as { scripts?: Record<string, string> };
  pkg.scripts = { ...pkg.scripts, check: "fast types && tsc --noEmit" };
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** Fills the layout's `{/* fast:nav *\/}` marker; a layout without one is left alone. */
async function writeNavLinks(
  layoutPath: string,
  links: NavLink[],
  o: { useTailwind: boolean },
): Promise<void> {
  const layout = withNavLinks(await Bun.file(layoutPath).text(), links, o);
  if (layout !== null) await writeFile(layoutPath, layout);
}

async function writeTitles(dir: string, appName: string): Promise<void> {
  const configPath = join(dir, "fast.config.ts");
  await writeFile(configPath, withTitles(await Bun.file(configPath).text(), appName));
}

async function writeSeo(dir: string, appName: string): Promise<void> {
  const configPath = join(dir, "fast.config.ts");
  await writeFile(configPath, withSeoBlock(await Bun.file(configPath).text(), appName));
  await cp(join(TEMPLATES_DIR, "seo"), dir, { recursive: true });
  await rm(join(dir, SEO_REMOVES), { force: true });
}

/**
 * PRD-130: the Dockerfile, .dockerignore and CI workflow, and `server.health` in fast.config.ts,
 * which the Dockerfile's HEALTHCHECK polls.
 */
export async function writeDeploy(
  dir: string,
  appName: string,
  o: { useDb: boolean; release: Release | null },
): Promise<void> {
  for (const file of deployFiles({ name: appName, useDb: o.useDb, release: o.release })) {
    const target = join(dir, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content);
  }
  const configPath = join(dir, "fast.config.ts");
  const config = existsSync(configPath) ? await Bun.file(configPath).text() : null;
  await writeFile(configPath, withHealth(config));
}

export function deploySection(appName: string, useDb: boolean, release: Release | null): string {
  const releases = releasesDir(release);
  const build =
    releases === null
      ? `docker build -t ${appName} .`
      : `docker build --build-context fast-releases=${releases} -t ${appName} .`;
  const volume = useDb ? ` -v ${appName}-data:/app/data` : "";
  return [
    "## Deploy",
    "`Dockerfile` builds the app on the official Bun image and runs `fast start` as a non-root user. Its health check polls `/healthz` (`server.health` in `fast.config.ts`), which answers 503 once the server is shutting down. Run `bun install` first: the image installs from `bun.lock`.",
    ["```bash", build, `docker run -p 3000:3000 --env-file .env${volume} ${appName}`, "```"].join(
      "\n",
    ),
    "Environment variables are passed at `docker run`, never built in: `.dockerignore` keeps `.env` out of the image.",
    ...(useDb
      ? [
          `The database lives at \`/app/data/app.db\` in the container, on the \`${appName}-data\` volume. Migrate once before the first start: \`docker run --rm -v ${appName}-data:/app/data ${appName} bun node_modules/.bin/fast db:migrate\`.`,
        ]
      : []),
  ].join("\n\n");
}

// PRD-88: route files import ./$types, which tsc resolves only once it is generated.
export function typesSection(): string {
  return [
    "## Types",
    "Each route imports its own types from `./$types` (`Ctx`, `LoaderArgs`, `PageProps`), generated into `.fast/` with `.fast/routes.d.ts`. `bun run dev` and `bun run build` keep them current; in a fresh checkout or a CI job, write them before type-checking:",
    "```bash\nbun run types        # writes .fast/routes.d.ts and ./$types\nbunx tsc --noEmit\n```",
  ].join("\n\n");
}

export function upgradeSection(): string {
  return [
    "## Staying up to date",
    "`bun run dev`, `bun run build` and `bun run start` say when a newer local Fast release exists.",
    "```bash\nbun run upgrade      # move @fast/* to the newest release and reinstall\n```",
  ].join("\n\n");
}

function readme(
  name: string,
  o: {
    useTailwind: boolean;
    useDb: boolean;
    useAuth: boolean;
    useSeo: boolean;
    useDeploy: boolean;
    fromRelease: boolean;
    release: Release | null;
  },
): string {
  const sections = [
    `# ${name}\n\nA [Fast](https://github.com/tusharjain3105/fast) app.`,
    [
      "## Develop",
      "```bash\nbun run dev\n```",
      "- App: http://localhost:3000\n- Fast Studio: http://localhost:3000/__studio",
      "Any other Fast command runs as `bunx fast <command>`, for example `bunx fast db:rollback`.",
    ].join("\n\n"),
    typesSection(),
  ];
  sections.push(
    "## Installable app\n\nThe `app` block in `fast.config.ts` serves `/manifest.webmanifest` and puts the theme color and icon tags on every page, so the app can be added to a home screen. The icons in `public/` (`icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) are a neutral placeholder: replace them with your own at the same sizes.",
  );
  if (o.useDb) {
    sections.push(
      [
        "## Database",
        "```bash\nbun run db:migrate     # apply pending db/migrations/*.sql files\nbun run db:new <name>  # create the next migration pair: NNNN_<name>.sql and .down.sql\nbun run db:push        # add tables and columns declared in db/index.ts (development)\nbun run db:seed        # run db/seed.ts\n```",
        "`db:migrate` runs only the SQL files in `db/migrations/`. `db:push` applies `db/index.ts` itself: after adding a table or column there, run it, or write a migration.",
        "`/todos` reads and writes the database through server functions in `server/todos.server.ts`, with the typed table API (`db.todos.find()`, `db.todos.insert()`) that `db/index.ts` declares. Explore the schema and run queries in Studio's Database panel.",
        [
          "### Add a column",
          "For a database other people or production use, the change is a migration. A due date on todos, for example:",
          "1. Add the column to the table in `db/index.ts`: `dueDate: column.text(),`",
          "2. Create the migration pair:\n\n   ```bash\n   bun run db:new add-due-date   # db/migrations/0002_add-due-date.sql and .down.sql\n   ```",
          "3. Write the change in the `.sql` file and its reverse in the `.down.sql` file:\n\n   ```sql\n   ALTER TABLE todos ADD COLUMN dueDate TEXT;\n   ```\n\n   ```sql\n   ALTER TABLE todos DROP COLUMN dueDate;\n   ```",
          "4. Apply it:\n\n   ```bash\n   bun run db:migrate\n   ```",
          "`db/index.ts` and the migrations describe the same tables: change both, and `db:migrate` says when they drift apart. `db.todos.insert({ title, dueDate })` then type-checks, and `bunx fast db:rollback` runs the `.down.sql`.",
        ].join("\n\n"),
      ].join("\n\n"),
    );
  }
  if (o.useAuth) {
    sections.push(
      "## Protected area\n\n`routes/admin/_middleware.ts` guards everything under `/admin` on the server. `/login` and `/signup` use email and password with `@fast/auth`. Before starting, set `SESSION_SECRET` in .env to the output of `openssl rand -base64 48`. Set `BETTER_AUTH_URL` to your app origin when it differs from http://localhost:3000.",
    );
  }
  if (o.useTailwind) {
    sections.push(
      '## Styling\n\nTailwind v4 with a shadcn-inspired theme. Reusable UI lives in `routes/_ui/`.\n\nIcons come from [Lucide](https://lucide.dev/icons): `import { Zap } from "~icons/lucide"` compiles to an inline SVG that follows `currentColor`. Any other [Iconify set](https://icon-sets.iconify.design) works after `bun add -d @iconify-json/<set>`. `bun run types` (and `bun run dev` and `bun run build`) write their types to `.fast/icons.d.ts`.',
    );
  }
  if (o.useSeo) {
    sections.push(
      "## SEO\n\nEvery page carries a meta description, a canonical link and Open Graph tags, and the app serves `/sitemap.xml` and `/robots.txt`. Before you ship, set `server.origin` and `seo.description` in `fast.config.ts` and replace `public/og.png`; `bun run build` warns until you do. A page sets its own with `export const description` and `export const image`.",
    );
  }
  if (o.useDeploy) {
    sections.push(deploySection(name, o.useDb, o.release));
  }
  if (o.fromRelease) {
    sections.push(upgradeSection());
  }
  return `${sections.join("\n\n")}\n`;
}
