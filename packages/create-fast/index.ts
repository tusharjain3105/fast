#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import kleur from "kleur";
import prompts, { type PromptObject } from "prompts";

import {
  ciWorkflowSource,
  dockerfileSource,
  dockerignoreSource,
  HEALTH_COMMENT,
  HEALTH_PATH,
  releasesDir,
} from "./deploy-files";
import { envExampleSource, envSource } from "./env-files";
import { initRepo } from "./git";
import { pinFastDeps } from "./manifest";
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
import { copyStarter, listStarters, type Starter, startersRoot } from "./starters";

const argv = Bun.argv.slice(2);
const { values, positionals } = parseArgs({
  args: argv,
  options: {
    tailwind: { type: "boolean" },
    db: { type: "boolean" },
    auth: { type: "boolean" },
    seo: { type: "boolean" },
    deploy: { type: "boolean" },
    git: { type: "boolean" },
    install: { type: "boolean" },
    yes: { type: "boolean", short: "y" },
    tutorial: { type: "boolean" },
    template: { type: "string" },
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

function fail(message: string): never {
  console.log(kleur.red(`${message}\n`));
  process.exit(1);
}

// prompts spins forever when stdin ends mid-question (CI, `< /dev/null`), so a
// closed stdin while a question is open exits instead.
let stdinClosed = false;
process.stdin.once("end", () => {
  stdinClosed = true;
});

async function ask(question: Omit<PromptObject, "name">): Promise<unknown> {
  const watch = setInterval(() => {
    if (stdinClosed) fail("stdin closed before every question was answered. Pass flags or --yes.");
  }, 50);
  try {
    return (await prompts({ ...question, name: "v" } as PromptObject)).v;
  } finally {
    clearInterval(watch);
  }
}

// ---------------------------------------------------------------------------
// Resolve options (explicit flag > prompt > default-with-`--yes`)
// ---------------------------------------------------------------------------
let projectName = positionals[0] as string | undefined;
if (!projectName && !yes) {
  const answer = await ask({
    type: "text",
    message: "What is your project named?",
    initial: "my-fast-app",
    validate: (v: string) => (v.trim().length > 0 ? true : "Project name is required"),
  });
  projectName = (answer as string | undefined)?.trim();
}
if (!projectName) abort();
const name: string = projectName;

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

// ---------------------------------------------------------------------------
// How to start: tutorial, template, or blank (flag > prompt > blank)
// ---------------------------------------------------------------------------
let allStarters: Starter[] = [];
try {
  allStarters = listStarters(startersRoot(import.meta.dir));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function resolveStart(all: Starter[]): Promise<Starter | null> {
  const tutorial = all.find((starter) => starter.kind === "tutorial") ?? null;
  const templates = all.filter((starter) => starter.kind === "template");
  const available = templates.length === 0 ? "none yet" : templates.map((s) => s.name).join(", ");
  const blankFlags = ["tailwind", "db", "auth", "seo"].filter((key) => flag(key) !== undefined);
  const wantsTutorial = values.tutorial === true;
  const templateArg = values.template;

  if (wantsTutorial && templateArg !== undefined) {
    fail("--tutorial and --template cannot be used together.");
  }
  if (templateArg !== undefined) {
    // strict:false hands back `true` for a bare flag, or swallows the next flag as the value.
    if (typeof templateArg !== "string" || templateArg === "" || templateArg.startsWith("-")) {
      fail(`--template needs a name. Available: ${available}`);
    }
  }
  if ((wantsTutorial || templateArg !== undefined) && blankFlags.length > 0) {
    const chosen = wantsTutorial ? "--tutorial" : "--template";
    fail(
      `--${blankFlags[0]} only applies to a blank app; ${chosen} already includes everything it needs.`,
    );
  }
  if (wantsTutorial) {
    return (
      tutorial ??
      fail(
        "The tutorial is not available yet. Start from a template (--template <name>) or a blank app.",
      )
    );
  }
  if (templateArg !== undefined) {
    return (
      templates.find((starter) => starter.name === templateArg) ??
      fail(`Unknown template "${templateArg}". Available: ${available}`)
    );
  }
  if (blankFlags.length > 0 || yes) return null;

  const choices = [
    ...(tutorial === null ? [] : [{ title: "Learn Fast (guided tutorial)", value: "tutorial" }]),
    ...(templates.length === 0 ? [] : [{ title: "Start from a template", value: "template" }]),
    { title: "Blank app (pick features)", value: "blank" },
  ];
  if (choices.length === 1) return null;
  const how = await ask({
    type: "select",
    message: "How do you want to start?",
    choices,
    initial: 0,
  });
  if (how === undefined) abort();
  if (how === "blank") return null;
  if (how === "tutorial") return tutorial;
  const which = await ask({
    type: "select",
    message: "Which template?",
    choices: templates.map((s) => ({ title: s.title, description: s.description, value: s.name })),
    initial: 0,
  });
  return templates.find((starter) => starter.name === which) ?? abort();
}

const start = await resolveStart(allStarters);

async function resolveStyling(): Promise<boolean> {
  const f = flag("tailwind");
  if (f !== undefined) return f;
  if (yes) return true;
  const v = await ask({
    type: "select",
    message: "Styling",
    choices: [
      { title: "Tailwind + shadcn-style UI (recommended)", value: true },
      { title: "None (plain CSS)", value: false },
    ],
    initial: 0,
  });
  if (v === undefined) abort();
  return v as boolean;
}

async function resolveConfirm(key: string, message: string, def: boolean): Promise<boolean> {
  const f = flag(key);
  if (f !== undefined) return f;
  if (yes) return def;
  const v = await ask({ type: "confirm", message, initial: def });
  if (v === undefined) abort();
  return v as boolean;
}

const useTailwind = start === null ? await resolveStyling() : true;
const useDb =
  start === null
    ? await resolveConfirm("db", "Add a SQLite database (createDb from @fast/core)?", false)
    : false;
const useAuth =
  start === null
    ? await resolveConfirm("auth", "Add a protected /admin area (middleware demo)?", false)
    : false;
// PRD-127: placeholders for search and link previews, which `fast build` reminds about.
const useSeo = start === null ? await resolveConfirm("seo", "Set up SEO?", true) : false;
// PRD-130: a Dockerfile, a CI workflow and the health route they poll. Starters get them too.
const useDeploy = await resolveConfirm("deploy", "Add deployment files (Dockerfile, CI)?", true);
const useGit = await resolveConfirm("git", "Initialise a git repository?", true);
const doInstall = await resolveConfirm("install", "Install dependencies now?", true);

// ---------------------------------------------------------------------------
// Scaffold
// ---------------------------------------------------------------------------
const templates = templatesDir;

async function scaffoldBlank(): Promise<void> {
  await cp(join(templates, "base"), targetDir, { recursive: true });
  // Written here, not shipped as a template file: package packers drop a .gitignore.
  // .fast holds build output, flows.db and the dev mail catcher's messages.
  await writeFile(
    join(targetDir, ".gitignore"),
    ["node_modules", "dist", ".fast", ".env", "*.db", "*.db-*", ""].join("\n"),
  );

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
  await writeNavLinks(join(targetDir, "routes", "_layout.tsx"), navLinks({ useDb, useAuth }), {
    useTailwind,
  });
  await writeTitles(targetDir, name);
  if (useSeo) await writeSeo(targetDir, name);
  if (useDeploy) await writeDeploy(targetDir, name, { useDb });

  // package.json — name, workspace deps, scripts, and feature devDeps.
  const pkgPath = join(targetDir, "package.json");
  const pkg = JSON.parse(await Bun.file(pkgPath).text());
  pkg.name = name;
  const pinned = pinFastDeps(pkg, release);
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
    ...(useDb ? { "db:migrate": "fast db:migrate", "db:seed": "fast db:seed" } : {}),
    ...(release !== null ? { upgrade: "fast upgrade" } : {}),
  };

  if (useTailwind) {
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
  await writeFile(join(targetDir, "env.ts"), envSource({ useDb, useAuth }));
  await writeFile(join(targetDir, ".env.example"), envExampleSource({ useDb, useAuth }));
  await writeFile(
    join(targetDir, "README.md"),
    readme(name, {
      useTailwind,
      useDb,
      useAuth,
      useSeo,
      useDeploy,
      fromRelease: release !== null,
    }),
  );
}

async function scaffoldStarter(starter: Starter): Promise<void> {
  await copyStarter(starter.dir, targetDir);
  const pkgPath = join(targetDir, "package.json");
  const pkg = pinFastDeps(JSON.parse(await Bun.file(pkgPath).text()), release);
  pkg.name = name;
  // The README's `bun run types`, for a starter made before it had one.
  pkg.scripts = { types: "fast types", ...pkg.scripts };
  if (release !== null) pkg.scripts = { ...pkg.scripts, upgrade: "fast upgrade" };
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  const readmePath = join(targetDir, "README.md");
  const readme = existsSync(readmePath) ? await Bun.file(readmePath).text() : "";
  const body = readme.startsWith("# ") ? readme.slice(readme.indexOf("\n") + 1) : `\n${readme}`;
  const upgrade = release === null ? "" : `\n${upgradeSection()}\n`;
  // A starter with a database names it in DATABASE_URL, as the db option does.
  const useDb = pkg.scripts?.["db:migrate"] !== undefined;
  const deploy = useDeploy ? `\n${deploySection(name, useDb)}\n` : "";
  const types = `\n${typesSection()}\n`;
  await writeFile(readmePath, `# ${name}\n${body.trimEnd()}\n${types}${deploy}${upgrade}`);
  if (useDeploy) await writeDeploy(targetDir, name, { useDb });
}

console.log(kleur.blue(`\n⚡ Creating a new Fast project in ${kleur.bold(targetDir)}...\n`));

try {
  await mkdir(targetDir, { recursive: true });
  if (start === null) await scaffoldBlank();
  else await scaffoldStarter(start);

  if (useGit) {
    await initRepo(targetDir);
  }
  if (doInstall) {
    console.log(kleur.dim("Installing dependencies...\n"));
    await Bun.spawn(["bun", "install"], { cwd: targetDir, stdout: "inherit", stderr: "inherit" })
      .exited;
    // So the app type-checks before its first dev or build run.
    await Bun.spawn(["bun", "run", "types"], {
      cwd: targetDir,
      stdout: "inherit",
      stderr: "inherit",
    }).exited;
  }

  // Summary
  console.log(kleur.green("\n✨ Project created!\n"));
  const included =
    start === null
      ? summary({ useTailwind, useDb, useAuth, useSeo, useDeploy, useGit })
      : `${start.title} ${start.kind}${useDeploy ? ", Dockerfile and CI" : ""}${useGit ? ", git" : ""}`;
  console.log(kleur.dim("  Included: ") + included);
  console.log();
  console.log(kleur.cyan("Next steps:\n"));
  console.log(kleur.cyan(`  cd ${projectName}`));
  if (!doInstall) {
    console.log(kleur.cyan("  bun install"));
    console.log(kleur.cyan("  bun run types        # route types for tsc and the editor"));
  }
  const steps =
    start === null
      ? [
          ...(useDb ? ["bun run db:migrate   # create the todos table"] : []),
          ...(useDb ? ["bun run db:seed      # add two example todos"] : []),
        ]
      : start.nextSteps;
  for (const step of steps) console.log(kleur.cyan(`  ${step}`));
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

/**
 * PRD-125, PRD-126 and PRD-128: the app's name as the title, in the titleTemplate and as
 * the app block's names in the template's fast.config.ts, which ships "My App".
 */
async function writeTitles(dir: string, appName: string): Promise<void> {
  const configPath = join(dir, "fast.config.ts");
  const config = await Bun.file(configPath).text();
  await writeFile(
    configPath,
    config
      .replaceAll('"My App"', JSON.stringify(appName))
      .replace('"%s | My App"', JSON.stringify(`%s | ${appName}`)),
  );
}

/**
 * PRD-127: the seo block and `server.origin` as placeholders, the template's og.png, and no
 * static robots.txt, so the generated one (naming the sitemap) is served.
 */
async function writeSeo(dir: string, appName: string): Promise<void> {
  const configPath = join(dir, "fast.config.ts");
  const config = await Bun.file(configPath).text();
  const block = [
    `  server: { origin: "https://example.com" }, // TODO: your site's public URL`,
    "  seo: {",
    `    description: ${JSON.stringify(`TODO: one sentence about ${appName}`)}, // the default meta description`,
    `    image: "/og.png", // default social preview, in public/`,
    "  },",
  ].join("\n");
  const anchor = /^ {2}titleTemplate: .*\n/m;
  const match = anchor.exec(config);
  if (match === null) throw new Error("fast.config.ts has no titleTemplate line to follow");
  const at = match.index + match[0].length;
  await writeFile(configPath, `${config.slice(0, at)}${block}\n${config.slice(at)}`);
  await cp(join(templates, "seo"), dir, { recursive: true });
  await rm(join(dir, "public", "robots.txt"), { force: true });
}

function summary(o: {
  useTailwind: boolean;
  useDb: boolean;
  useAuth: boolean;
  useSeo: boolean;
  useDeploy: boolean;
  useGit: boolean;
}): string {
  const parts = ["Fast core"];
  if (o.useTailwind) parts.push("Tailwind + UI kit");
  if (o.useDb) parts.push("SQLite database + todos page");
  if (o.useAuth) parts.push("protected /admin");
  if (o.useSeo) parts.push("SEO tags, sitemap and robots.txt");
  if (o.useDeploy) parts.push("Dockerfile, CI and /healthz");
  if (o.useGit) parts.push("git");
  return parts.join(", ");
}

/**
 * PRD-130: the Dockerfile, .dockerignore and CI workflow, and `server.health` in fast.config.ts,
 * which the Dockerfile's HEALTHCHECK polls.
 */
async function writeDeploy(dir: string, appName: string, o: { useDb: boolean }): Promise<void> {
  await writeFile(
    join(dir, "Dockerfile"),
    dockerfileSource({
      name: appName,
      bunVersion: Bun.version,
      useDb: o.useDb,
      releasesDir: releasesDir(release),
    }),
  );
  await writeFile(join(dir, ".dockerignore"), dockerignoreSource());
  await mkdir(join(dir, ".github", "workflows"), { recursive: true });
  await writeFile(
    join(dir, ".github", "workflows", "ci.yml"),
    ciWorkflowSource({ bunVersion: Bun.version, releasesDir: releasesDir(release) }),
  );
  await writeHealth(join(dir, "fast.config.ts"));
}

/** Adds server.health, into the server block the SEO option wrote when there is one. */
async function writeHealth(configPath: string): Promise<void> {
  const health = `health: ${JSON.stringify(HEALTH_PATH)},`;
  if (!existsSync(configPath)) {
    await writeFile(
      configPath,
      [
        'import { defineConfig } from "@fast/core/config";',
        "",
        "export default defineConfig({",
        `  ${HEALTH_COMMENT}`,
        `  server: { ${health.slice(0, -1)} },`,
        "});",
        "",
      ].join("\n"),
    );
    return;
  }
  const config = await Bun.file(configPath).text();
  const seoServer = /^ {2}server: \{ (origin: .*) \},( \/\/ .*)?\n/m;
  const seo = seoServer.exec(config);
  if (seo !== null) {
    const block = [
      "  server: {",
      `    ${seo[1]},${seo[2] ?? ""}`,
      `    ${HEALTH_COMMENT}`,
      `    ${health}`,
      "  },",
      "",
    ].join("\n");
    await writeFile(configPath, config.replace(seoServer, block));
    return;
  }
  const block = `  ${HEALTH_COMMENT}\n  server: { ${health.slice(0, -1)} },\n`;
  const anchor = /^ {2}titleTemplate: .*\n/m.exec(config);
  const at = anchor === null ? config.lastIndexOf("});") : anchor.index + anchor[0].length;
  await writeFile(configPath, `${config.slice(0, at)}${block}${config.slice(at)}`);
}

function deploySection(appName: string, useDb: boolean): string {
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
function typesSection(): string {
  return [
    "## Types",
    "Each route imports its own types from `./$types` (`Ctx`, `LoaderArgs`, `PageProps`), generated into `.fast/` with `.fast/routes.d.ts`. `bun run dev` and `bun run build` keep them current; in a fresh checkout or a CI job, write them before type-checking:",
    "```bash\nbun run types        # writes .fast/routes.d.ts and ./$types\nbunx tsc --noEmit\n```",
  ].join("\n\n");
}

function upgradeSection(): string {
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
        "```bash\nbun run db:migrate   # apply migrations\nbun run db:seed      # seed data\n```",
        "`/todos` reads and writes the database through server functions in `server/todos.server.ts`. Explore the schema and run queries in Studio's Database panel.",
      ].join("\n\n"),
    );
  }
  if (o.useAuth) {
    sections.push(
      "## Protected area\n\n`routes/admin/_middleware.ts` guards everything under `/admin` on the server. `/login` sets a demo cookie; swap it for `@fast/session` before shipping.",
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
    sections.push(deploySection(name, o.useDb));
  }
  if (o.fromRelease) {
    sections.push(upgradeSection());
  }
  return `${sections.join("\n\n")}\n`;
}
