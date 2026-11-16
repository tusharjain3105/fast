#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import kleur from "kleur";
import prompts, { type PromptObject } from "prompts";

import { initRepo, initRepoWithCommit } from "./git";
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
import {
  deploySection,
  scaffoldBlank,
  scaffoldStudioApp,
  STUDIO_BASE,
  STUDIO_BASE_COMMIT,
  typesSection,
  upgradeSection,
  writeDeploy,
} from "./scaffold";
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
    studio: { type: "boolean" },
    terminal: { type: "boolean" },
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
// PRD-154 FR5: build in Fast Studio, or in the terminal as before (flag > prompt > terminal)
// ---------------------------------------------------------------------------

// Answers that only the terminal path asks for, so passing one means the terminal.
const TERMINAL_CHOICES = ["tailwind", "db", "auth", "seo", "deploy"];

async function resolveWhere(): Promise<"studio" | "terminal"> {
  const terminalFlags = [
    ...TERMINAL_CHOICES.filter((key) => flag(key) !== undefined).map((key) => `--${key}`),
    ...(values.tutorial === true ? ["--tutorial"] : []),
    ...(values.template !== undefined ? ["--template"] : []),
    ...(yes ? ["--yes"] : []),
  ];
  if (values.studio === true && values.terminal === true) {
    fail("--studio and --terminal cannot be used together.");
  }
  if (values.studio === true) {
    const first = terminalFlags[0] ?? (flag("git") === false ? "--no-git" : undefined);
    if (first !== undefined) {
      fail(
        first === "--no-git"
          ? "--no-git does not apply with --studio: Studio keeps its checkpoints in git."
          : `${first} is a terminal choice; with --studio you describe the app in Studio instead.`,
      );
    }
    return "studio";
  }
  if (values.terminal === true || terminalFlags.length > 0) return "terminal";
  // Piped input, CI or a script: the terminal path, exactly as before this question existed.
  if (process.stdin.isTTY !== true || process.stdout.isTTY !== true) return "terminal";
  const where = await ask({
    type: "select",
    message: "Build in Studio or in the terminal?",
    choices: [
      {
        title: "In Fast Studio",
        description: "Describe the app; your Claude Code plans and builds it with you",
        value: "studio",
      },
      { title: "In the terminal", description: "Pick features here, then code", value: "terminal" },
    ],
    initial: 0,
  });
  if (where === undefined) abort();
  return where as "studio" | "terminal";
}

/** The Studio path: the base app Studio builds on, installed and committed, and how to open it. */
async function createForStudio(): Promise<void> {
  const doInstall = flag("install") !== false;
  console.log(
    kleur.blue(`\n⚡ Creating a new Fast app for Studio in ${kleur.bold(targetDir)}...\n`),
  );
  try {
    await mkdir(targetDir, { recursive: true });
    await scaffoldStudioApp({ targetDir, name, ...STUDIO_BASE, release });
    if (doInstall) {
      console.log(kleur.dim("Installing dependencies...\n"));
      await Bun.spawn(["bun", "install"], { cwd: targetDir, stdout: "inherit", stderr: "inherit" })
        .exited;
      await Bun.spawn(["bun", "run", "types"], {
        cwd: targetDir,
        stdout: "inherit",
        stderr: "inherit",
      }).exited;
    }
    await initRepoWithCommit(targetDir, STUDIO_BASE_COMMIT);
  } catch (err) {
    console.error(kleur.red("\nFailed to create project:"), err);
    process.exit(1);
  }
  console.log(kleur.green("\n✨ Project created!\n"));
  console.log(kleur.dim("  Included: ") + summary({ ...STUDIO_BASE, useGit: true }));
  console.log();
  console.log(kleur.cyan("Open it in Fast Studio:\n"));
  console.log(kleur.cyan(`  cd ${name}`));
  if (!doInstall) console.log(kleur.cyan("  bun install"));
  console.log(kleur.cyan("  bunx fast studio --open\n"));
  console.log(
    kleur.dim(
      "  Studio asks what to build. Your own Claude Code plans it with you and builds it on a\n" +
        "  git branch; nothing reaches main until you keep it. Without --open it prints the URL.\n",
    ),
  );
}

if ((await resolveWhere()) === "studio") {
  await createForStudio();
  process.exit(0);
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
  const deploy = useDeploy ? `\n${deploySection(name, useDb, release)}\n` : "";
  const types = `\n${typesSection()}\n`;
  await writeFile(readmePath, `# ${name}\n${body.trimEnd()}\n${types}${deploy}${upgrade}`);
  if (useDeploy) await writeDeploy(targetDir, name, { useDb, release });
}

console.log(kleur.blue(`\n⚡ Creating a new Fast project in ${kleur.bold(targetDir)}...\n`));

try {
  await mkdir(targetDir, { recursive: true });
  if (start === null) {
    await scaffoldBlank({
      targetDir,
      name,
      useTailwind,
      useDb,
      useAuth,
      useSeo,
      useDeploy,
      release,
    });
  } else await scaffoldStarter(start);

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
