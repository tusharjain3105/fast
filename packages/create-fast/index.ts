#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import kleur from "kleur";
import prompts from "prompts";

import {
  fastHome,
  findMonorepoRoot,
  isInside,
  isWorkspaceMember,
  readLatestRelease,
  readRelease,
  type Release,
  staleNotice,
  templatesLagNotice,
} from "./releases";

const argv = Bun.argv.slice(2);
const { values, positionals } = parseArgs({
  args: argv,
  options: {
    tailwind: { type: "boolean" },
    db: { type: "boolean" },
    auth: { type: "boolean" },
    git: { type: "boolean" },
    install: { type: "boolean" },
    yes: { type: "boolean", short: "y" },
  },
  strict: false,
});

const yes = values.yes === true;

const ownVersion = (
  JSON.parse(readFileSync(join(import.meta.dir, "package.json"), "utf8")) as { version: string }
).version;
const home = fastHome();
const templatesDir = join(import.meta.dir, "templates");

for (const notice of [
  staleNotice(ownVersion, readLatestRelease(home)),
  templatesLagNotice(
    ownVersion,
    readFileSync(join(templatesDir, ".synced-version"), "utf8").trim(),
  ),
]) {
  if (notice !== null) console.log(kleur.yellow(`${notice}\n`));
}

// A flag is "explicit" if --flag or --no-flag was passed; otherwise undefined → ask.
function flag(name: string): boolean | undefined {
  if (argv.includes(`--no-${name}`)) return false;
  if (values[name] === true) return true;
  return undefined;
}

function abort(): never {
  console.log(kleur.red("\nAborted."));
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Resolve options (explicit flag > prompt > default-with-`--yes`)
// ---------------------------------------------------------------------------
let projectName = positionals[0] as string | undefined;
if (!projectName && !yes) {
  const r = await prompts({
    type: "text",
    name: "name",
    message: "What is your project named?",
    initial: "my-fast-app",
    validate: (v: string) => (v.trim().length > 0 ? true : "Project name is required"),
  });
  projectName = (r.name as string | undefined)?.trim();
}
if (!projectName) abort();

const targetDir = join(process.cwd(), projectName);
if (existsSync(targetDir)) {
  console.log(kleur.red(`Error: ${projectName} already exists.\n`));
  process.exit(1);
}

// Inside the Fast repo a project runs the checkout through the workspace.
// Anywhere else it installs the local release this scaffolder came from, so its
// templates and the framework it pins always match.
const monorepoRoot = findMonorepoRoot(import.meta.dir);
const inRepo = monorepoRoot !== null && isInside(targetDir, monorepoRoot);
if (monorepoRoot !== null && inRepo && !isWorkspaceMember(targetDir, monorepoRoot)) {
  console.log(
    kleur.red(
      `${projectName} would be inside the Fast repo but not under apps/, so @fast/* cannot link.\n` +
        "Create it under apps/ to run the checkout, or outside the repo to install a release.\n",
    ),
  );
  process.exit(1);
}
const release: Release | null = inRepo ? null : readRelease(home, ownVersion);
if (!inRepo && release === null) {
  console.log(
    kleur.red(
      `No local Fast release v${ownVersion} in ${join(home, "releases")}.\n` +
        "Make one from the Fast repo first: bun run release minor\n",
    ),
  );
  process.exit(1);
}

async function resolveStyling(): Promise<boolean> {
  const f = flag("tailwind");
  if (f !== undefined) return f;
  if (yes) return true;
  const r = await prompts({
    type: "select",
    name: "v",
    message: "Styling",
    choices: [
      { title: "Tailwind + shadcn-style UI (recommended)", value: true },
      { title: "None (plain CSS)", value: false },
    ],
    initial: 0,
  });
  if (r.v === undefined) abort();
  return r.v as boolean;
}

async function resolveConfirm(key: string, message: string, def: boolean): Promise<boolean> {
  const f = flag(key);
  if (f !== undefined) return f;
  if (yes) return def;
  const r = await prompts({ type: "confirm", name: "v", message, initial: def });
  if (r.v === undefined) abort();
  return r.v as boolean;
}

const useTailwind = await resolveStyling();
const useDb = await resolveConfirm(
  "db",
  "Add a SQLite database (Drizzle-free, @fast/core)?",
  false,
);
const useAuth = await resolveConfirm(
  "auth",
  "Add a protected /admin area (middleware demo)?",
  false,
);
const useGit = await resolveConfirm("git", "Initialise a git repository?", true);
const doInstall = await resolveConfirm("install", "Install dependencies now?", true);

// ---------------------------------------------------------------------------
// Scaffold
// ---------------------------------------------------------------------------
const templates = templatesDir;

console.log(kleur.blue(`\n⚡ Creating a new Fast project in ${kleur.bold(targetDir)}...\n`));

try {
  await mkdir(targetDir, { recursive: true });
  await cp(join(templates, "base"), targetDir, { recursive: true });

  // Overlays — copied over the base (overwrite where files collide).
  // Each feature has a plain variant and, where it renders UI, a tailwind one
  // copied over it.
  const overlays: string[] = [];
  if (useTailwind) overlays.push("tailwind");
  if (useDb) overlays.push("db", ...(useTailwind ? ["db-tailwind"] : []));
  if (useAuth) overlays.push("auth", ...(useTailwind ? ["auth-tailwind"] : []));
  for (const overlay of overlays) {
    await cp(join(templates, overlay), targetDir, { recursive: true });
  }
  await writeNavLinks(join(targetDir, "pages", "_layout.tsx"), navLinks({ useDb, useAuth }), {
    useTailwind,
  });

  // package.json — name, workspace deps, scripts, and feature devDeps.
  const pkgPath = join(targetDir, "package.json");
  const pkg = JSON.parse(await Bun.file(pkgPath).text());
  pkg.name = projectName;
  pkg.dependencies = pkg.dependencies ?? {};
  for (const name of ["@fast/core", "@fast/compiler", "@fast/cli"]) {
    const tarball = release?.tarballs[name];
    pkg.dependencies[name] = tarball === undefined ? "workspace:*" : `file:${tarball}`;
  }
  delete pkg.dependencies.fast;
  // The base template lists @fast/cli under devDependencies as "latest". Left
  // there it is declared twice, and the "latest" copy sends the install to the
  // registry for a package that is not published, which fails the whole install
  // before any file is fetched. Dependencies is the copy that wins.
  for (const name of Object.keys(pkg.devDependencies ?? {})) {
    if (name.startsWith("@fast/")) delete pkg.devDependencies[name];
  }
  // Scripts, because `fast` is not on PATH inside a project: every command the
  // next steps and README mention has to run as `bun run <name>`.
  pkg.scripts = {
    ...pkg.scripts,
    dev: "fast dev",
    build: "fast build",
    start: "fast start",
    ...(useDb ? { "db:migrate": "fast db:migrate", "db:seed": "fast db:seed" } : {}),
    ...(release !== null ? { upgrade: "fast upgrade" } : {}),
  };

  if (useTailwind) {
    pkg.devDependencies = {
      ...pkg.devDependencies,
      "@tailwindcss/postcss": "^4.2.1",
      postcss: "^8.5.8",
      tailwindcss: "^4.2.1",
    };
  }
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  // Extras
  await writeFile(
    join(targetDir, ".env.example"),
    "# Environment variables for your Fast app\n# DATABASE_URL=./db/app.db\n",
  );
  await writeFile(
    join(targetDir, "README.md"),
    readme(projectName, { useTailwind, useDb, useAuth, fromRelease: release !== null }),
  );

  if (useGit) {
    await Bun.spawn(["git", "init"], { cwd: targetDir, stdout: "ignore", stderr: "ignore" }).exited;
  }
  if (doInstall) {
    console.log(kleur.dim("Installing dependencies...\n"));
    await Bun.spawn(["bun", "install"], { cwd: targetDir, stdout: "inherit", stderr: "inherit" })
      .exited;
  }

  // Summary
  console.log(kleur.green("\n✨ Project created!\n"));
  console.log(kleur.dim("  Included: ") + summary({ useTailwind, useDb, useAuth, useGit }));
  console.log();
  console.log(kleur.cyan("Next steps:\n"));
  console.log(kleur.cyan(`  cd ${projectName}`));
  if (!doInstall) console.log(kleur.cyan("  bun install"));
  if (useDb) console.log(kleur.cyan("  bun run db:migrate   # create the todos table"));
  if (useDb) console.log(kleur.cyan("  bun run db:seed      # add two example todos"));
  console.log(kleur.cyan("  bun run dev          # app + Studio at /__studio\n"));
  console.log(kleur.dim("  Any other Fast command: bunx fast <command>\n"));
} catch (err) {
  console.error(kleur.red("\nFailed to create project:"), err);
  process.exit(1);
}

function navLinks(o: { useDb: boolean; useAuth: boolean }): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = [];
  if (o.useDb) links.push({ href: "/todos", label: "Todos" });
  if (o.useAuth) links.push({ href: "/admin", label: "Admin" });
  return links;
}

/**
 * Replaces the `{/* fast:nav *\/}` marker line in the layout with a link per
 * chosen feature, styled like the links already there. The marker is removed
 * even when there is nothing to add, so no project ships with it.
 */
async function writeNavLinks(
  layoutPath: string,
  links: { href: string; label: string }[],
  o: { useTailwind: boolean },
): Promise<void> {
  const layout = await Bun.file(layoutPath).text();
  const marker = /^( *)\{\/\* fast:nav \*\/\}\n/m;
  const match = marker.exec(layout);
  if (match === null) return;
  const indent = match[1] ?? "";
  const style = o.useTailwind
    ? 'className="text-sm text-muted-foreground hover:text-foreground"'
    : 'style={{ color: "#38bdf8", textDecoration: "none" }}';
  const markup = links
    .map((l) => `${indent}<a href="${l.href}" ${style}>\n${indent}  ${l.label}\n${indent}</a>\n`)
    .join("");
  await writeFile(layoutPath, layout.replace(marker, markup));
}

function summary(o: {
  useTailwind: boolean;
  useDb: boolean;
  useAuth: boolean;
  useGit: boolean;
}): string {
  const parts = ["Fast core"];
  if (o.useTailwind) parts.push("Tailwind + UI kit");
  if (o.useDb) parts.push("SQLite database + todos page");
  if (o.useAuth) parts.push("protected /admin");
  if (o.useGit) parts.push("git");
  return parts.join(", ");
}

function readme(
  name: string,
  o: { useTailwind: boolean; useDb: boolean; useAuth: boolean; fromRelease: boolean },
): string {
  const sections = [
    `# ${name}\n\nA [Fast](https://github.com/tusharjain3105/fast) app.`,
    [
      "## Develop",
      "```bash\nbun run dev\n```",
      "- App: http://localhost:3000\n- Fast Studio: http://localhost:3000/__studio",
      "Any other Fast command runs as `bunx fast <command>`, for example `bunx fast db:rollback`.",
    ].join("\n\n"),
  ];
  if (o.useDb) {
    sections.push(
      [
        "## Database",
        "```bash\nbun run db:migrate   # apply migrations\nbun run db:seed      # seed data\n```",
        "`/todos` reads and writes the database through server functions in `server/todos.server.ts`. Explore the schema and run queries in Studio's Database panel.",
      ].join("\n\n"),
    );
  }
  if (o.useAuth) {
    sections.push(
      "## Protected area\n\n`pages/admin/_middleware.ts` guards everything under `/admin` on the server. `/login` sets a demo cookie; swap it for `@fast/session` before shipping.",
    );
  }
  if (o.useTailwind) {
    sections.push(
      "## Styling\n\nTailwind v4 with a shadcn-inspired theme. Reusable UI lives in `pages/_ui/`.",
    );
  }
  if (o.fromRelease) {
    sections.push(
      [
        "## Staying up to date",
        "`bun run dev`, `bun run build` and `bun run start` say when a newer local Fast release exists.",
        "```bash\nbun run upgrade      # move @fast/* to the newest release and reinstall\n```",
      ].join("\n\n"),
    );
  }
  return `${sections.join("\n\n")}\n`;
}
