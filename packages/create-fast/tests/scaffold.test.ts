// `bun create fast` scaffolding (PRD-36.4 + scaffolder options).
//
// Tests drive the CLI via flags so no interactive prompt blocks on stdin. One test
// exercises the name prompt by flagging every boolean option (so only the text prompt
// for the name remains) and feeding it through stdin.
//
// In-repo checks scaffold under apps/, the only place create-fast accepts inside the
// repo: the generated app uses `workspace:*` deps for @fast/*, which only resolve for
// a workspace member.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { checkAppIconFiles } from "../../cli/src/app-manifest";
import { validateFastConfig } from "../../cli/src/config";
import { readSecurityConfig } from "../../cli/src/security-config";
import { type Answer, answerPrompts } from "./answer-prompts";
import { writeStarter } from "./starter-fixture";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const CREATE_FAST = join(REPO_ROOT, "packages", "create-fast", "index.ts");
const CLI = join(REPO_ROOT, "packages", "cli", "src", "index.ts");
const VERSION = (
  JSON.parse(readFileSync(join(REPO_ROOT, "packages", "create-fast", "package.json"), "utf8")) as {
    version: string;
  }
).version;

// A scaffold outside the repo pins @fast/* to the local release matching
// create-fast's version, so the tests give it one. The tarballs need not exist:
// nothing here installs them.
const FIXTURE_HOME = mkdtempSync(join(tmpdir(), "fast-home-fixture-"));
function writeRelease(home: string, version: string): Record<string, string> {
  const tarballs = Object.fromEntries(
    ["core", "cli", "compiler", "session", "auth", "cache"].map((pkg) => [
      `@fast/${pkg}`,
      join(home, "releases", version, `fast-${pkg}-${version}.tgz`),
    ]),
  );
  tarballs["create-fast"] = join(home, "releases", version, `create-fast-${version}.tgz`);
  mkdirSync(join(home, "releases", version), { recursive: true });
  const release = JSON.stringify({ version, tarballs });
  writeFileSync(join(home, "releases", version, "release.json"), release);
  writeFileSync(join(home, "releases", "latest.json"), release);
  return tarballs;
}
writeRelease(FIXTURE_HOME, VERSION);

// Non-interactive base flags — no styling/db/git/install prompts, nothing installed.
const BASE = ["--no-tailwind", "--no-db", "--no-auth", "--no-git", "--no-install"];

// PRD-127 and PRD-130: a blank app is asked "Set up SEO?" and "Add deployment files?". Tests
// about other options answer no unless they say otherwise, so their file lists stay as they were.
function withSeoAnswer(args: string[]): string[] {
  const has = (...flags: string[]): boolean => args.some((arg) => flags.includes(arg));
  const seo = has("--seo", "--no-seo", "--yes", "-y", "--template", "--tutorial")
    ? []
    : ["--no-seo"];
  const deploy = has("--deploy", "--no-deploy", "--yes", "-y") ? [] : ["--no-deploy"];
  return [...args, ...seo, ...deploy];
}

async function runScaffold(
  cwd: string,
  name: string,
  args: string[] = BASE,
  home: string = FIXTURE_HOME,
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(["bun", CREATE_FAST, name, ...withSeoAnswer(args)], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, FAST_HOME: home },
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

// No name argument — flag every boolean so ONLY the name text-prompt fires; feed stdin.
async function runScaffoldInteractive(cwd: string, name: string): Promise<void> {
  const proc = Bun.spawn(["bun", CREATE_FAST, ...withSeoAnswer(BASE)], {
    cwd,
    env: { ...process.env, FAST_HOME: FIXTURE_HOME },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(`${name}\n`);
  await proc.stdin.end();
  await proc.exited;
}

function linkWorkspacePackages(appDir: string): void {
  const fastModules = join(appDir, "node_modules", "@fast");
  mkdirSync(fastModules, { recursive: true });
  for (const pkg of ["core", "cli", "compiler", "auth", "session"]) {
    symlinkSync(join(REPO_ROOT, "packages", pkg), join(fastModules, pkg));
  }
  // The template's tsconfig names "bun" in types, which an install would provide.
  mkdirSync(join(appDir, "node_modules", "@types"), { recursive: true });
  symlinkSync(
    join(REPO_ROOT, "node_modules", "@types", "bun"),
    join(appDir, "node_modules", "@types", "bun"),
  );
  // The templates' schemas (PRD-145); core installs the same Zod for its own tests.
  symlinkSync(
    join(REPO_ROOT, "packages", "core", "node_modules", "zod"),
    join(appDir, "node_modules", "zod"),
  );
}

// A fresh app name under apps/. Hidden, so a run that dies before cleanup leaves
// nothing that looks like a real app.
function repoApp(prefix: string): { cwd: string; name: string; dir: string } {
  const name = `.${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  const cwd = join(REPO_ROOT, "apps");
  return { cwd, name, dir: join(cwd, name) };
}

// ---------------------------------------------------------------------------
// Base scaffold (no options)
// ---------------------------------------------------------------------------
describe("create-fast: base project", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-test-"));
    await runScaffold(tmpDir, "my-app");
    appDir = join(tmpDir, "my-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("generates the expected base file set (no tailwind/db overlays)", () => {
    for (const f of [
      "package.json",
      "tsconfig.json",
      "routes/_layout.tsx",
      "routes/index.tsx",
      "routes/about/index.tsx",
      "README.md",
      ".env.example",
      "env.ts",
      "public/favicon.ico",
      "public/robots.txt",
      "public/icon.svg",
      "public/icon-192.png",
      "public/icon-512.png",
      "public/apple-touch-icon.png",
    ]) {
      expect(existsSync(join(appDir, f))).toBe(true);
    }
    expect(existsSync(join(appDir, "routes/global.css"))).toBe(false);
    expect(existsSync(join(appDir, "db/index.ts"))).toBe(false);
  });

  it("ignores .fast, local databases and .env in git (PRD-151: caught dev mail lives in .fast)", () => {
    const ignore = readFileSync(join(appDir, ".gitignore"), "utf8").split("\n");
    for (const line of ["node_modules", ".fast", ".env", "*.db"]) expect(ignore).toContain(line);
  });

  it("wires @fast/* workspace deps and dev/build/start scripts inside the repo", async () => {
    const app = repoApp("create-fast-ws");
    await runScaffold(app.cwd, app.name);
    const pkg = JSON.parse(readFileSync(join(app.dir, "package.json"), "utf8"));
    rmSync(app.dir, { recursive: true, force: true });
    expect(pkg.dependencies["@fast/core"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/compiler"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/cli"]).toBe("workspace:*");
    expect(pkg.dependencies.fast).toBeUndefined();
    expect(pkg.scripts.dev).toBe("fast dev");
    expect(pkg.scripts.build).toBe("fast build");
    expect(pkg.scripts.format).toBe("bun fmt");
  });

  it("writes a typed fast.config.ts titled by the app's name (PRD-125, PRD-126)", () => {
    expect(readFileSync(join(appDir, "fast.config.ts"), "utf8")).toBe(
      [
        'import { defineConfig } from "@fast/core/config";',
        "",
        "export default defineConfig({",
        "  // Shown in the browser tab when a page sets no title of its own.",
        '  title: "my-app",',
        "  // Wraps every page title. Remove it to show page titles as they are.",
        '  titleTemplate: "%s | my-app",',
        "  // The document language, for screen readers and search engines.",
        '  lang: "en",',
        "  // Static files served at the site root.",
        '  publicDir: "public",',
        "  // An installable app: /manifest.webmanifest, and the theme color and icon tags on",
        "  // every page. Each icon is a file in public/; swap in your own. Remove to turn it off.",
        "  app: {",
        '    name: "my-app",',
        "    // Shown under the home screen icon; keep it to about 12 characters.",
        '    shortName: "my-app",',
        '    themeColor: "#0f172a",',
        '    backgroundColor: "#ffffff",',
        "    icons: {",
        '      svg: "/icon.svg",',
        '      png192: "/icon-192.png",',
        '      png512: "/icon-512.png",',
        '      apple: "/apple-touch-icon.png",',
        "    },",
        "  },",
        "  // Security headers and a strict Content-Security-Policy are on by default.",
        "  // To load a script from another origin, list it here (additive, typed):",
        "  // security: {",
        '  //   csp: { scriptSrc: ["https://cdn.example.com"] },',
        "  // },",
        "});",
        "",
      ].join("\n"),
    );
    // The config wraps titles; a layout template as well would wrap them twice.
    const layout = readFileSync(join(appDir, "routes/_layout.tsx"), "utf8");
    expect(layout).not.toContain("titleTemplate");
    expect(layout).not.toContain("Fast App");
    expect(readFileSync(join(appDir, "routes/about/index.tsx"), "utf8")).toContain(
      'export const title = "About";',
    );
  });

  it("the commented security example, uncommented, is a valid config (PRD-77)", () => {
    const config = readFileSync(join(appDir, "fast.config.ts"), "utf8");
    const example = config
      .split("\n")
      .filter((line) => /^\s*\/\/ (security: \{|  |\},)/.test(line))
      .map((line) => line.replace("// ", ""))
      .join("\n");
    expect(example).toContain("security: {");
    const parsed: unknown = new Function(`return { ${example} };`)();
    const valid = validateFastConfig(parsed, appDir) as { security: unknown };
    const settings = readSecurityConfig(valid.security);
    expect(settings.csp === false ? [] : settings.csp.additions.scriptSrc).toEqual([
      "https://cdn.example.com",
    ]);
  });

  it("home page demonstrates state() and links to the second page", () => {
    const page = readFileSync(join(appDir, "routes/index.tsx"), "utf8");
    expect(page).toContain("state(");
    expect(page).toContain("href={routes.about.index}");
  });
});

// ---------------------------------------------------------------------------
// Tailwind + shadcn-style UI overlay
// ---------------------------------------------------------------------------
describe("create-fast: --tailwind", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-tw-"));
    await runScaffold(tmpDir, "tw-app", [
      "--tailwind",
      "--no-db",
      "--no-git",
      "--no-install",
      "--no-auth",
    ]);
    appDir = join(tmpDir, "tw-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("adds the Tailwind stylesheet and the UI kit", () => {
    expect(existsSync(join(appDir, "routes/global.css"))).toBe(true);
    expect(existsSync(join(appDir, "routes/_ui/button.tsx"))).toBe(true);
    expect(existsSync(join(appDir, "routes/_ui/card.tsx"))).toBe(true);
    expect(readFileSync(join(appDir, "routes/global.css"), "utf8")).toContain(
      '@import "tailwindcss"',
    );
    expect(readFileSync(join(appDir, "routes/_layout.tsx"), "utf8")).toContain(
      'import "./global.css"',
    );
  });

  it("adds tailwind devDependencies", () => {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.devDependencies.tailwindcss).toBeDefined();
    expect(pkg.devDependencies["@tailwindcss/postcss"]).toBeDefined();
    expect(pkg.devDependencies.postcss).toBeDefined();
  });

  // PRD-131: the UI option ships Lucide, and the home page uses one icon.
  it("adds @iconify-json/lucide and an icon on the home page", () => {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.devDependencies["@iconify-json/lucide"]).toBeDefined();
    expect(readFileSync(join(appDir, "routes/index.tsx"), "utf8")).toMatch(
      /import \{ \w+ \} from "~icons\/lucide";/,
    );
  });
});

describe("create-fast: --no-tailwind", () => {
  it("ships no icon set", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "fast-create-plain-"));
    try {
      await runScaffold(tmpDir, "plain-app", BASE);
      const pkg = JSON.parse(readFileSync(join(tmpDir, "plain-app", "package.json"), "utf8"));
      expect(pkg.devDependencies?.["@iconify-json/lucide"]).toBeUndefined();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Database overlay
// ---------------------------------------------------------------------------
describe("create-fast: --db", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-db-"));
    await runScaffold(tmpDir, "db-app", [
      "--db",
      "--no-tailwind",
      "--no-git",
      "--no-install",
      "--no-auth",
    ]);
    appDir = join(tmpDir, "db-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("scaffolds db/index.ts, seed, and a migration", () => {
    expect(existsSync(join(appDir, "db/index.ts"))).toBe(true);
    expect(existsSync(join(appDir, "db/seed.ts"))).toBe(true);
    expect(existsSync(join(appDir, "db/migrations/0001_init.sql"))).toBe(true);
    expect(existsSync(join(appDir, "db/migrations/0001_init.down.sql"))).toBe(true);
    // Uses the @fast/core createDb shape (Studio + `fast db:*` compatible).
    expect(readFileSync(join(appDir, "db/index.ts"), "utf8")).toContain("createDb");
  });

  // PRD-54 FR4: the add-a-column steps are where a developer changing the schema looks.
  it("db/index.ts points to the add-a-column steps in the README", () => {
    const index = readFileSync(join(appDir, "db/index.ts"), "utf8");
    expect(index).toContain("bun run db:new");
    expect(index).toContain("README.md");
  });

  it("the README walks through adding a column with db:new and db:migrate", () => {
    const readme = readFileSync(join(appDir, "README.md"), "utf8");
    const section = readme.slice(readme.indexOf("### Add a column"));
    expect(section).toContain("db/index.ts");
    expect(section).toContain("bun run db:new add-due-date");
    expect(section).toContain("ALTER TABLE todos ADD COLUMN dueDate TEXT;");
    expect(section).toContain("ALTER TABLE todos DROP COLUMN dueDate;");
    expect(section).toContain("bun run db:migrate");
  });
});

// ---------------------------------------------------------------------------
// Two-way binding: the home pages show the idiom PRD-59 made possible
// ---------------------------------------------------------------------------
describe("create-fast: home page binds an input two way", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-bind-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  for (const styling of ["--no-tailwind", "--tailwind"]) {
    it(`${styling} - binds bind:value={name} with no hand-written input handler`, async () => {
      await runScaffold(tmpDir, "app", [
        styling,
        "--no-db",
        "--no-git",
        "--no-install",
        "--no-auth",
      ]);
      const page = readFileSync(join(tmpDir, "app", "routes/index.tsx"), "utf8");
      expect(page).toContain("bind:value={name}");
      expect(page).not.toMatch(/[^:]value=\{name/);
      expect(page).not.toContain("onInput");
    });

    it(`${styling} - the todos draft binds with bind:value`, async () => {
      await runScaffold(tmpDir, "app", [styling, "--db", "--no-git", "--no-install", "--no-auth"]);
      const page = readFileSync(join(tmpDir, "app", "routes/todos/index.tsx"), "utf8");
      expect(page).toContain("bind:value={draft.title}");
      expect(page).not.toMatch(/[^:]value=\{draft/);
    });
  }
});

// ---------------------------------------------------------------------------
// --db: a page that reads the database through rpc()
// ---------------------------------------------------------------------------
describe("create-fast: --db wires a todos page to the database", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-todos-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  for (const styling of ["--no-tailwind", "--tailwind"]) {
    it(`${styling}: adds server functions, a todos page, and a nav link`, async () => {
      await runScaffold(tmpDir, "app", [styling, "--db", "--no-git", "--no-install", "--no-auth"]);
      const appDir = join(tmpDir, "app");
      const server = readFileSync(join(appDir, "server/todos.server.ts"), "utf8");
      expect(server).toContain("rpc(");
      for (const fn of ["listTodos", "addTodo", "toggleTodo"]) {
        expect(server).toContain(`export const ${fn} = rpc(`);
      }
      const page = readFileSync(join(appDir, "routes/todos/index.tsx"), "utf8");
      expect(page).toContain('from "../../server/todos.server"');
      expect(page).toContain("query(");
      // PRD-49: the add form works with JavaScript off, through the same action.
      expect(page).toContain("<Form of={draft}");
      expect(page).toContain("action: addTodo");
      expect(server).toContain("async ({ title })");
      const layout = readFileSync(join(appDir, "routes/_layout.tsx"), "utf8");
      expect(layout).toContain("href={routes.todos.index}");
      expect(layout).not.toContain("fast:nav");
      // An unkeyed For matches rows by index; the docs say always key a row.
      expect(page).toContain("key={todo.id}");
      // For types each row from `each`, so the row function needs no annotation.
      expect(page).toContain("{(todo) => (");
      expect(page).not.toContain("(todo: Todo)");
      // PRD-162: the schema uses the typed columns, and the server module the table API.
      const schema = readFileSync(join(appDir, "db/index.ts"), "utf8");
      expect(schema).toContain("column.uuid().primaryKey()");
      expect(schema).toContain("column.timestamp().notNull().defaultNow()");
      expect(server).toContain("db.todos.find(");
      expect(server).toContain("db.todos.insert(");
      expect(server).not.toContain("db._db");
    });
  }

  // PRD-133: the server marks the current page's link aria-current="page".
  it("--tailwind: every nav link styles its aria-current page", async () => {
    await runScaffold(tmpDir, "app", ["--tailwind", "--db", "--auth", "--no-git", "--no-install"]);
    const layout = readFileSync(join(tmpDir, "app/routes/_layout.tsx"), "utf8");
    // PRD-161: every nav link is a routes value, the injected ones included.
    const links = layout.match(/<a\s+href=\{[^}]+\}[^>]*>/g) ?? [];
    expect(links.map((l) => l.match(/href=\{([^}]+)\}/)?.[1])).toEqual([
      "routes.index",
      "routes.about.index",
      "routes.todos.index",
      "routes.admin.index",
    ]);
    expect(layout).toContain("aria-[current=page]:text-foreground");
    // The brand link to / is already bold; every other link highlights on its own page.
    for (const link of links.slice(1)) expect(link).toContain("className={navLinkClass}");
  });

  it("leaves the todos page and link out without --db", async () => {
    await runScaffold(tmpDir, "app");
    const appDir = join(tmpDir, "app");
    expect(existsSync(join(appDir, "server"))).toBe(false);
    expect(existsSync(join(appDir, "routes/todos"))).toBe(false);
    const layout = readFileSync(join(appDir, "routes/_layout.tsx"), "utf8");
    expect(layout).not.toContain("routes.todos");
    expect(layout).not.toContain("fast:nav");
  });
});

// ---------------------------------------------------------------------------
// --auth: a protected directory guarded by _middleware.ts
// ---------------------------------------------------------------------------
describe("create-fast: --auth adds a protected admin area", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-auth-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  for (const styling of ["--no-tailwind", "--tailwind"]) {
    it(`${styling}: adds middleware, admin, login and logout, and a nav link`, async () => {
      await runScaffold(tmpDir, "app", [styling, "--no-db", "--auth", "--no-git", "--no-install"]);
      const appDir = join(tmpDir, "app");
      const middleware = readFileSync(join(appDir, "routes/admin/_middleware.ts"), "utf8");
      expect(middleware).toContain("redirectResponse(");
      expect(existsSync(join(appDir, "routes/admin/index.tsx"))).toBe(true);
      const login = readFileSync(join(appDir, "routes/login.tsx"), "utf8");
      expect(login).toContain("export default");
      expect(login).toContain("@fast/auth/client");
      expect(middleware).toContain("getAuth().getSessionWithHeaders(ctx.request)");
      expect(existsSync(join(appDir, "routes/signup.tsx"))).toBe(true);
      expect(readFileSync(join(appDir, "routes/logout.ts"), "utf8")).toContain(
        "export async function POST",
      );
      const layout = readFileSync(join(appDir, "routes/_layout.tsx"), "utf8");
      expect(layout).toContain("href={routes.admin.index}");
    });
  }

  it("is off by default, including under --yes", async () => {
    await runScaffold(tmpDir, "app", ["--yes", "--no-git", "--no-install"]);
    const appDir = join(tmpDir, "app");
    expect(existsSync(join(appDir, "routes/admin"))).toBe(false);
    expect(existsSync(join(appDir, "routes/login.tsx"))).toBe(false);
    const layout = readFileSync(join(appDir, "routes/_layout.tsx"), "utf8");
    expect(layout).not.toContain("routes.admin");
  });
});

// ---------------------------------------------------------------------------
// Interactive name prompt
// ---------------------------------------------------------------------------
describe("create-fast: prompts for a name when none is given", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-prompt-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("scaffolds using the name entered at the prompt", async () => {
    await runScaffoldInteractive(tmpDir, "prompted-app");
    const appDir = join(tmpDir, "prompted-app");
    expect(existsSync(join(appDir, "package.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).name).toBe(
      "prompted-app",
    );
  });
});

// ---------------------------------------------------------------------------
// Live serve — fast dev responds with SSR HTML
// ---------------------------------------------------------------------------
describe("create-fast: fast dev serves the scaffold", () => {
  let app: { cwd: string; name: string; dir: string };

  beforeEach(() => {
    app = repoApp("create-fast-serve");
  });
  afterEach(() => rmSync(app.dir, { recursive: true, force: true }));

  it("serves SSR HTML containing the counter", async () => {
    await runScaffold(app.cwd, app.name);
    const appDir = app.dir;
    linkWorkspacePackages(appDir);
    const port = 8791;

    const server = Bun.spawn(["bun", CLI, "dev", appDir, "--port", String(port)], {
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });

    try {
      let html = "";
      for (let i = 0; i < 50; i++) {
        try {
          const res = await fetch(`http://localhost:${port}/`);
          if (res.ok) {
            html = await res.text();
            break;
          }
        } catch {
          // server not up yet
        }
        await Bun.sleep(150);
      }
      expect(html).toContain("⚡ Fast");
      expect(html).toContain("Count:");
      expect(html).toContain(`<title>Home | ${app.name}</title>`);
      // PRD-106: the template's public/ folder is served at the site root.
      const favicon = await fetch(`http://localhost:${port}/favicon.ico`);
      expect(favicon.status).toBe(200);
      expect([...new Uint8Array(await favicon.arrayBuffer()).slice(0, 4)]).toEqual([0, 0, 1, 0]);
      expect(await (await fetch(`http://localhost:${port}/robots.txt`)).text()).toContain(
        "User-agent",
      );
    } finally {
      server.kill();
      await server.exited;
    }
  }, 20000);
});

// ---------------------------------------------------------------------------
// Template integrity: the scaffolded app must reference things that exist.
//
// The existing tests assert which files get written, not whether their contents
// resolve. That let two breakages through: the db template kept importing
// createDb from the @fast/core barrel after it moved to @fast/core/server, and
// the generated package.json depended on "fast", which is an unrelated package
// on the public registry.
// ---------------------------------------------------------------------------
describe("create-fast: the generated manifest is installable", () => {
  // The other tests symlink @fast/* into node_modules by hand and never run
  // `bun install`, so they cannot see a manifest that resolves to nothing.
  // These assert on the manifest itself.
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-manifest-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("declares each @fast package exactly once", async () => {
    await runScaffold(dir, "app");
    const pkg = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    const deps = Object.keys(pkg.dependencies ?? {});
    const devDeps = Object.keys(pkg.devDependencies ?? {});
    const both = deps.filter((name) => devDeps.includes(name));
    expect(both).toEqual([]);
  });

  it("does not leave a @fast package in devDependencies", async () => {
    // A @fast package in devDependencies as "latest" would send the install to the
    // registry, 404 on an unpublished package, and fail before a file is fetched; and a
    // production install would drop it, which the server bundle needs (PRD-159).
    await runScaffold(dir, "app");
    const pkg = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    const strays = Object.keys(pkg.devDependencies ?? {}).filter((n) => n.startsWith("@fast/"));
    expect(strays).toEqual([]);
  });

  it("leaves upgrade out of a workspace app's README, where it does nothing", async () => {
    const app = repoApp("create-fast-ws");
    await runScaffold(app.cwd, app.name);
    const readme = readFileSync(join(app.dir, "README.md"), "utf8");
    rmSync(app.dir, { recursive: true, force: true });
    expect(readme).not.toContain("upgrade");
  });

  it("pins every @fast dependency to the workspace inside the repo", async () => {
    const app = repoApp("create-fast-ws");
    await runScaffold(app.cwd, app.name, [
      "--no-git",
      "--no-install",
      "--no-auth",
      "--tailwind",
      "--db",
    ]);
    const pkg = JSON.parse(readFileSync(join(app.dir, "package.json"), "utf8"));
    rmSync(app.dir, { recursive: true, force: true });
    for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
      if (name.startsWith("@fast/")) expect(range).toBe("workspace:*");
    }
  });
});

describe("create-fast: the scaffold type-checks", () => {
  // The tailwind UI kit typed its components as `children?: Node`, which rejects
  // `<Button>Save</Button>` even though that is exactly how the generated
  // routes/index.tsx calls it. Nothing caught it: no test ran tsc over a scaffold, so a
  // fresh project failed `bun run check` on its first commit.
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-tsc-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // Every overlay has a plain and a tailwind variant, so both are checked.
  for (const styling of ["--tailwind", "--no-tailwind"]) {
    it(`emits no type errors with ${styling}, --db and --auth`, async () => {
      await runScaffold(dir, "app", ["--no-git", "--no-install", "--auth", styling, "--db"]);
      const appDir = join(dir, "app");
      linkWorkspacePackages(appDir);
      mkdirSync(join(appDir, "node_modules", "@iconify-json"), { recursive: true });
      symlinkSync(
        join(REPO_ROOT, "node_modules", "@iconify-json", "lucide"),
        join(appDir, "node_modules", "@iconify-json", "lucide"),
      );
      // `bun run types`, as the README says after install: icons and each route's ./$types.
      const types = Bun.spawnSync(["bun", CLI, "types"], { cwd: appDir });
      expect(types.stderr.toString()).toBe("");
      expect(types.exitCode).toBe(0);
      const tsconfig = JSON.parse(readFileSync(join(appDir, "tsconfig.json"), "utf8"));
      expect(tsconfig.compilerOptions.rootDirs).toEqual([".", ".fast/types"]);

      const proc = Bun.spawn(
        ["bun", "x", "tsc", "--noEmit", "--project", join(appDir, "tsconfig.json")],
        { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
      );
      const out = await new Response(proc.stdout).text();
      const err = await new Response(proc.stderr).text();
      await proc.exited;
      const errors = `${out}${err}`.split("\n").filter((line) => line.includes("error TS"));
      expect(errors).toEqual([]);
    }, 60_000);
  }
});

// ---------------------------------------------------------------------------
// Live serve with every option: the guard and the database page actually work
// ---------------------------------------------------------------------------
describe("create-fast: fast dev serves the db and auth overlays", () => {
  let app: { cwd: string; name: string; dir: string };
  beforeEach(() => {
    app = repoApp("create-fast-full");
  });
  afterEach(() => rmSync(app.dir, { recursive: true, force: true }));

  async function cli(appDir: string, ...args: string[]): Promise<void> {
    const proc = Bun.spawn(["bun", CLI, ...args], { cwd: appDir, stdout: "pipe", stderr: "pipe" });
    await proc.exited;
  }

  it("redirects /admin until logged in, and renders seeded todos", async () => {
    await runScaffold(app.cwd, app.name, [
      "--tailwind",
      "--db",
      "--auth",
      "--no-git",
      "--no-install",
    ]);
    const appDir = app.dir;
    linkWorkspacePackages(appDir);
    await cli(appDir, "db:migrate");
    await cli(appDir, "db:seed");
    const port = 8792;
    const base = `http://localhost:${port}`;

    const server = Bun.spawn(["bun", CLI, "dev", appDir, "--port", String(port)], {
      env: { ...process.env, SESSION_SECRET: crypto.randomUUID(), BETTER_AUTH_URL: base },
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });

    try {
      for (let i = 0; i < 50; i++) {
        try {
          if ((await fetch(`${base}/`)).ok) break;
        } catch {
          // server not up yet
        }
        await Bun.sleep(150);
      }

      const anonymous = await fetch(`${base}/admin`, { redirect: "manual" });
      expect(anonymous.status).toBe(302);
      expect(anonymous.headers.get("location")).toBe("/login");

      const signup = await fetch(base + "/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({
          name: "Starter",
          email: "reader@example.test",
          password: crypto.randomUUID(),
        }),
      });
      expect(signup.status).toBe(200);
      const cookie = signup.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0])
        .join("; ");
      const refused = await fetch(base + "/logout", {
        method: "POST",
        headers: { cookie },
        redirect: "manual",
      });
      expect(refused.status).toBe(403);
      const admin = await fetch(`${base}/admin`, { headers: { cookie }, redirect: "manual" });
      expect(admin.status).toBe(200);

      // The list is a module-level query, which the server awaits: it is in the HTML,
      // with the add form posting the page for a browser without JavaScript.
      const todos = await fetch(`${base}/todos`);
      expect(todos.status).toBe(200);
      const html = await todos.text();
      expect(html).toContain("Try Fast Studio");
      expect(html).toMatch(/<form method="post" action="\/todos"/);
    } finally {
      server.kill();
      await server.exited;
    }
  }, 30_000);
});

describe("template integrity", () => {
  const templatesDir = join(import.meta.dir, "..", "templates");

  /** Every workspace package name, and the subpaths each one exports. */
  function workspaceExports(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const dir of readdirSync(join(REPO_ROOT, "packages"))) {
      const manifest = join(REPO_ROOT, "packages", dir, "package.json");
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, "utf8")) as {
        name: string;
        exports?: Record<string, unknown>;
      };
      const subpaths = new Set(Object.keys(pkg.exports ?? { ".": true }));
      out.set(pkg.name, subpaths);
    }
    return out;
  }

  function templateFiles(): string[] {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) found.push(full);
      }
    };
    walk(templatesDir);
    return found;
  }

  it("only imports @fast symbols that actually exist at that specifier", async () => {
    // Symbol-level, not subpath-level. A subpath check passes for
    // `import { createDb } from "@fast/core"` because @fast/core does export
    // ".", which is exactly how that regression reached the template.
    const offenders: string[] = [];

    for (const file of templateFiles()) {
      const src = readFileSync(file, "utf8");
      for (const match of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](@fast\/[^"']+)["']/g)) {
        const spec = match[2] as string;
        const named = (match[1] as string)
          .split(",")
          .map((n) =>
            n
              .trim()
              .split(/\s+as\s+/)[0]
              ?.trim(),
          )
          // Inline `type X` specifiers are erased at runtime; the tsc test covers them.
          .filter((n): n is string => Boolean(n) && n !== "type" && !n.startsWith("type "));

        let mod: Record<string, unknown>;
        try {
          mod = (await import(spec)) as Record<string, unknown>;
        } catch (err) {
          offenders.push(`${file}: cannot resolve ${spec} (${(err as Error).message})`);
          continue;
        }
        for (const name of named) {
          if (!(name in mod)) offenders.push(`${file}: ${spec} does not export ${name}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("declares dependencies that resolve to real workspace packages", () => {
    const exports = workspaceExports();
    const pkg = JSON.parse(readFileSync(join(templatesDir, "base", "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    // Only @fast/* entries are ours to verify; third-party pins are not.
    const ours = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ].filter((n) => n.startsWith("@fast/") || n === "fast");

    expect(ours.length).toBeGreaterThan(0);
    for (const name of ours) {
      expect(exports.has(name)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-61: release mode outside the repo, and the two warnings
// ---------------------------------------------------------------------------
describe("create-fast: outside the repo it installs from a local release", () => {
  let dir: string;
  let home: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-release-"));
    home = mkdtempSync(join(tmpdir(), "create-fast-home-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it("pins @fast/* to the tarballs of the release matching its own version", async () => {
    const tarballs = writeRelease(home, VERSION);
    const result = await runScaffold(dir, "app", BASE, home);
    expect(result.code).toBe(0);
    const pkg = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    for (const name of ["@fast/core", "@fast/cli", "@fast/compiler"]) {
      expect(pkg.dependencies[name]).toBe(`file:${tarballs[name]}`);
    }
  });

  it("overrides every @fast package to its tarball, so packed inter-package deps resolve", async () => {
    const tarballs = writeRelease(home, VERSION);
    await runScaffold(dir, "app", BASE, home);
    const pkg = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    for (const name of ["@fast/core", "@fast/session", "@fast/cache"]) {
      expect(pkg.overrides[name]).toBe(`file:${tarballs[name]}`);
    }
  });

  it("tells a release-installed app how to upgrade, in its README", async () => {
    writeRelease(home, VERSION);
    await runScaffold(dir, "app", BASE, home);
    const readme = readFileSync(join(dir, "app", "README.md"), "utf8");
    expect(readme).toContain("bun run upgrade");
  });

  it("refuses, creating nothing, when that release does not exist", async () => {
    const result = await runScaffold(dir, "app", BASE, home);
    expect(result.code).toBe(1);
    expect(result.output).toContain("bun run release");
    expect(existsSync(join(dir, "app"))).toBe(false);
  });

  it("warns that it is behind when a newer release exists", async () => {
    writeRelease(home, VERSION);
    const newer = writeRelease(home, "99.0.0");
    const result = await runScaffold(dir, "app", BASE, home);
    expect(result.code).toBe(0);
    expect(result.output).toContain("v99.0.0");
    expect(result.output).toContain(`bun add -g file:${newer["create-fast"]}`);
  });

  it("does not warn when it is the newest release", async () => {
    writeRelease(home, VERSION);
    const result = await runScaffold(dir, "app", BASE, home);
    // Only the scaffolder notice: the templates notice depends on .synced-version,
    // which lags on purpose between a release and the next sync.
    expect(result.output).not.toContain("is behind");
  });
});

// This suite runs from the pre-commit hook, which exports GIT_DIR and friends. The
// test's own git calls must drop them too, or they would act on the real repo.
const HOOK_GIT_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
];
function cleanGitEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of HOOK_GIT_VARS) delete env[name];
  return env;
}
function git(cwd: string, ...args: string[]): string {
  const proc = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    env: cleanGitEnv(),
  });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout.toString().trim();
}

describe("create-fast: --git ignores a git hook's environment", () => {
  let dir: string;
  let outer: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-git-"));
    outer = mkdtempSync(join(tmpdir(), "create-fast-outer-repo-"));
    git(outer, "init", "-q");
    git(outer, "commit", "-q", "--allow-empty", "-m", "outer");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outer, { recursive: true, force: true });
  });

  it("inits the new app's own repo and leaves the hook's repo untouched", async () => {
    const outerGit = join(outer, ".git");
    const headBefore = git(outer, "rev-parse", "HEAD");
    const configBefore = readFileSync(join(outerGit, "config"), "utf8");

    const args = [
      "--no-tailwind",
      "--no-db",
      "--no-auth",
      "--no-seo",
      "--no-deploy",
      "--git",
      "--no-install",
    ];
    const proc = Bun.spawn(["bun", CREATE_FAST, "app", ...args], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...cleanGitEnv(),
        FAST_HOME: FIXTURE_HOME,
        GIT_DIR: outerGit,
        GIT_INDEX_FILE: join(outerGit, "index"),
      },
    });
    expect(await proc.exited).toBe(0);

    expect(git(outer, "config", "core.bare")).toBe("false");
    expect(readFileSync(join(outerGit, "config"), "utf8")).toBe(configBefore);
    expect(git(outer, "rev-parse", "HEAD")).toBe(headBefore);
    expect(git(outer, "rev-list", "--count", "HEAD")).toBe("1");
    expect(existsSync(join(dir, "app", ".git", "HEAD"))).toBe(true);
    expect(git(join(dir, "app"), "rev-parse", "--show-toplevel")).toBe(
      realpathSync(join(dir, "app")),
    );
  });
});

describe("create-fast: inside the repo but outside apps/", () => {
  // `bunx create-fast` at the repo root used to write workspace:* deps into a
  // folder no workspace glob covers, so nothing linked and db:seed failed.
  it("refuses, creating nothing, and says where to scaffold instead", async () => {
    const cwd = mkdtempSync(join(REPO_ROOT, ".create-fast-root-"));
    const result = await runScaffold(cwd, "app");
    const created = existsSync(join(cwd, "app"));
    rmSync(cwd, { recursive: true, force: true });
    expect(result.code).toBe(1);
    expect(result.output).toContain("apps/");
    expect(result.output).toContain("outside the repo");
    expect(created).toBe(false);
  });

  it("accepts a direct child of a workspace glob, and nothing deeper", async () => {
    const { isWorkspaceMember } = await import("../releases");
    expect(isWorkspaceMember(join(REPO_ROOT, "apps", "blog"), REPO_ROOT)).toBe(true);
    expect(isWorkspaceMember(join(REPO_ROOT, "packages", "core"), REPO_ROOT)).toBe(true);
    expect(isWorkspaceMember(join(REPO_ROOT, "sample"), REPO_ROOT)).toBe(false);
    expect(isWorkspaceMember(join(REPO_ROOT, "apps", "blog", "nested"), REPO_ROOT)).toBe(false);
    expect(isWorkspaceMember(join(REPO_ROOT, "docs", "x"), REPO_ROOT)).toBe(false);
  });
});

describe("create-fast: template sync notice", () => {
  it("names the synced version and the skill when the framework has moved on", async () => {
    const { templatesLagNotice } = await import("../releases");
    const notice = templatesLagNotice("0.3.0", "0.2.0");
    expect(notice).toContain("v0.2.0");
    expect(notice).toContain("/sync-create-fast");
    expect(templatesLagNotice("0.2.0", "0.2.0")).toBeNull();
  });

  it("records a synced version no newer than the package", async () => {
    // A release bumps the version before the templates are re-synced, so lagging
    // is expected; being ahead would mean the file was edited by hand.
    const { compareVersions } = await import("../releases");
    const synced = readFileSync(
      join(REPO_ROOT, "packages", "create-fast", "templates", ".synced-version"),
      "utf8",
    ).trim();
    expect(compareVersions(synced, VERSION)).toBeLessThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// Every command the scaffolder tells you to run has to run as printed. `fast`
// is not on PATH in a new project, so bare `fast db:migrate` failed, and the
// natural guess, `bunx db:migrate`, asked Bun to install a package by that name.
// ---------------------------------------------------------------------------
describe("create-fast: the commands it prints are runnable", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-cmds-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const FULL = ["--tailwind", "--db", "--auth", "--no-git", "--no-install"];

  function commandLines(text: string): string[] {
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^(bun|bunx|fast)\b/.test(line));
  }

  it("adds db and upgrade scripts alongside dev, build and start", async () => {
    await runScaffold(dir, "app", FULL);
    const { scripts } = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    expect(scripts).toMatchObject({
      dev: "fast dev",
      build: "fast build",
      start: "fast start",
      "db:migrate": "fast db:migrate",
      "db:new": "fast db:new",
      "db:push": "fast db:push",
      "db:seed": "fast db:seed",
      upgrade: "fast upgrade",
    });
  });

  // PRD-88 review: tsc needs the generated route types, which `fast types` writes.
  it("ships a types script, run once after install and named in the README", async () => {
    const result = await runScaffold(dir, "app", FULL);
    const { scripts } = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    expect(scripts.types).toBe("fast types");
    const readme = readFileSync(join(dir, "app", "README.md"), "utf8");
    expect(readme).toContain("bun run types");
    expect(result.output).toContain("bun run types");
  });

  it("leaves db scripts out without --db", async () => {
    await runScaffold(dir, "app");
    const { scripts } = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    expect(scripts["db:migrate"]).toBeUndefined();
    expect(scripts["db:new"]).toBeUndefined();
    expect(scripts["db:push"]).toBeUndefined();
    expect(scripts["db:seed"]).toBeUndefined();
  });

  it("prints next steps and a README with no bare fast command", async () => {
    const result = await runScaffold(dir, "app", FULL);
    const readme = readFileSync(join(dir, "app", "README.md"), "utf8");
    for (const line of [...commandLines(result.output), ...commandLines(readme)]) {
      expect(line.startsWith("fast ")).toBe(false);
    }
    expect(result.output).toContain("bun run db:migrate");
    expect(result.output).toContain("bun run dev");
  });

  it("only mentions bun run scripts that the generated package.json defines", async () => {
    const result = await runScaffold(dir, "app", FULL);
    const readme = readFileSync(join(dir, "app", "README.md"), "utf8");
    const { scripts } = JSON.parse(readFileSync(join(dir, "app", "package.json"), "utf8"));
    const mentioned = [...`${result.output}\n${readme}`.matchAll(/bun run ([\w:-]+)/g)].map(
      (m) => m[1] as string,
    );
    expect(mentioned.length).toBeGreaterThan(0);
    for (const name of mentioned) expect(Object.keys(scripts)).toContain(name);
  });

  it("gives runnable commands in the generated source comments", async () => {
    await runScaffold(dir, "app", FULL);
    const seed = readFileSync(join(dir, "app", "db", "seed.ts"), "utf8");
    const hints = [...seed.matchAll(/Run with: (.+?)(?:\s{2,}|$)/gm)].map((m) => m[1] as string);
    expect(hints).toEqual(["bun run db:seed"]);
  });
});

// ---------------------------------------------------------------------------
// Starters: tutorial and templates
// ---------------------------------------------------------------------------
const GIT_INSTALL = ["--no-git", "--no-install", "--no-deploy"];

async function runWithStarters(
  cwd: string,
  starters: string,
  args: string[],
  answers: Answer[] = [],
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(["bun", CREATE_FAST, ...args], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, FAST_HOME: FIXTURE_HOME, FAST_STARTERS_DIR: starters },
  });
  const [out, err] = await Promise.all([
    answerPrompts(proc.stdout, proc.stdin, answers, { end: true }),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

const DOWN = "\x1b[B";
const HOW = "How do you want to start?";
const WHICH = "Which template?";

describe("create-fast - starters", () => {
  let tmpDir: string;
  let starters: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-starters-"));
    starters = join(tmpDir, "starters");
    writeStarter(starters, "blog");
    writeStarter(starters, "chat", { title: "Chat", description: "Rooms and presence." });
    writeStarter(starters, "learn", { kind: "tutorial", nextSteps: [] });
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("--template copies the starter, renamed, with pinned deps and no local files", async () => {
    const { code } = await runWithStarters(tmpDir, starters, [
      "app",
      "--template",
      "blog",
      ...GIT_INSTALL,
    ]);
    expect(code).toBe(0);
    const app = join(tmpDir, "app");
    expect(existsSync(join(app, "routes/index.tsx"))).toBe(true);
    for (const gone of ["starter.json", ".env", "db/app.db", "e2e", "playwright.config.ts"]) {
      expect(existsSync(join(app, gone))).toBe(false);
    }
    const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
    expect(pkg.name).toBe("app");
    expect(pkg.dependencies["@fast/session"]).toMatch(/^file:.*fast-session-/);
    expect(pkg.overrides["@fast/cache"]).toMatch(/^file:.*fast-cache-/);
    expect(pkg.scripts.upgrade).toBe("fast upgrade");
    const readme = readFileSync(join(app, "README.md"), "utf8");
    expect(readme.split("\n")[0]).toBe("# app");
    expect(readme).toContain("What this starter shows.");
    expect(readme).toContain("bun run upgrade");
    expect(readme).toContain("bun run types");
    expect(pkg.scripts.types).toBe("fast types");
  }, 60_000);

  it("--template prints the starter's next steps", async () => {
    const { output } = await runWithStarters(tmpDir, starters, [
      "app",
      "--template",
      "blog",
      ...GIT_INSTALL,
    ]);
    expect(output).toContain("bun run db:migrate");
    expect(output).toContain("bun run dev");
    expect(output).toContain("Title blog");
  }, 60_000);

  it("--tutorial copies the tutorial starter", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", "--tutorial", ...GIT_INSTALL]);
    expect(code).toBe(0);
    expect(JSON.parse(readFileSync(join(tmpDir, "app", "package.json"), "utf8")).name).toBe("app");
  }, 60_000);

  for (const [args, message] of [
    [["--template", "nope"], 'Unknown template "nope". Available: blog, chat'],
    [["--template"], "--template needs a name. Available: blog, chat"],
    [["--tutorial", "--template", "blog"], "--tutorial and --template cannot be used together"],
    [["--template", "blog", "--tailwind"], "--tailwind only applies to a blank app"],
    [["--tutorial", "--no-db"], "--db only applies to a blank app"],
    [["--template", "blog", "--seo"], "--seo only applies to a blank app"],
  ] as const) {
    it(`${args.join(" ")} - exits 1 and creates nothing`, async () => {
      const { code, output } = await runWithStarters(tmpDir, starters, [
        "app",
        ...args,
        ...GIT_INSTALL,
      ]);
      expect(code).toBe(1);
      expect(output).toContain(message);
      expect(existsSync(join(tmpDir, "app"))).toBe(false);
    }, 60_000);
  }

  it("--tutorial with no tutorial starter - says it is not available yet", async () => {
    rmSync(join(starters, "learn"), { recursive: true });
    const { code, output } = await runWithStarters(tmpDir, starters, [
      "app",
      "--tutorial",
      ...GIT_INSTALL,
    ]);
    expect(code).toBe(1);
    expect(output).toContain("The tutorial is not available yet");
  }, 60_000);

  it("prompt - Enter on the first choice starts the tutorial", async () => {
    const { code } = await runWithStarters(
      tmpDir,
      starters,
      ["app", ...GIT_INSTALL],
      [{ question: HOW, keys: "\n" }],
    );
    expect(code).toBe(0);
    expect(existsSync(join(tmpDir, "app", "routes/index.tsx"))).toBe(true);
  }, 60_000);

  it("prompt - template then the second template scaffolds that template", async () => {
    const { code, output } = await runWithStarters(
      tmpDir,
      starters,
      ["app", ...GIT_INSTALL],
      [
        { question: HOW, keys: `${DOWN}\n` },
        { question: WHICH, keys: `${DOWN}\n` },
      ],
    );
    expect(code).toBe(0);
    expect(output).toContain("Included: Chat template");
  }, 60_000);

  it("prompt - answers that arrive before their questions are drawn each reach their own", async () => {
    // One read carries both answers, as when the start is slow or the answers are piped. prompts
    // alone took the first and dropped the rest, and the run died with "stdin closed".
    const proc = Bun.spawn(["bun", CREATE_FAST, "app", ...GIT_INSTALL], {
      cwd: tmpDir,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, FAST_HOME: FIXTURE_HOME, FAST_STARTERS_DIR: starters },
    });
    proc.stdin.write(`${DOWN}\n${DOWN}\n`);
    await proc.stdin.end();
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    expect(await proc.exited).toBe(0);
    expect(`${out}${err}`).toContain("Included: Chat template");
  }, 60_000);

  it("prompt - hides Learn Fast when there is no tutorial", async () => {
    rmSync(join(starters, "learn"), { recursive: true });
    const { output } = await runWithStarters(
      tmpDir,
      starters,
      ["app", ...GIT_INSTALL],
      [
        { question: HOW, keys: "\n" },
        { question: WHICH, keys: "\n" },
      ],
    );
    expect(output).not.toContain("Learn Fast");
  }, 60_000);

  it("feature flags alone - blank app, no how-to-start prompt", async () => {
    const { code, output } = await runWithStarters(tmpDir, starters, [
      "app",
      "--db",
      "--no-tailwind",
      "--no-auth",
      "--no-seo",
      ...GIT_INSTALL,
    ]);
    expect(code).toBe(0);
    expect(output).not.toContain("How do you want to start?");
    expect(existsSync(join(tmpDir, "app", "routes/todos/index.tsx"))).toBe(true);
  }, 60_000);

  it("--yes alone - blank app with defaults", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", "--yes", ...GIT_INSTALL]);
    expect(code).toBe(0);
    expect(existsSync(join(tmpDir, "app", "routes/global.css"))).toBe(true);
    expect(existsSync(join(tmpDir, "app", "routes/todos"))).toBe(false);
  }, 60_000);

  it("stdin closed at a prompt - exits 1 instead of hanging", async () => {
    const proc = Bun.spawn(["bun", CREATE_FAST, "app", ...GIT_INSTALL], {
      cwd: tmpDir,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, FAST_HOME: FIXTURE_HOME, FAST_STARTERS_DIR: starters },
    });
    const timeout = setTimeout(() => proc.kill(), 5000);
    const code = await proc.exited;
    clearTimeout(timeout);
    expect(code).toBe(1);
    expect(await new Response(proc.stdout).text()).toContain("stdin closed");
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The blank app is unchanged by starters
// ---------------------------------------------------------------------------
describe("create-fast - blank file lists are unchanged", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-blank-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  function files(dir: string, prefix = ""): string[] {
    return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      return entry.isDirectory() ? files(dir, path) : [path];
    });
  }

  const PLAIN = [
    ".env.example",
    // PRD-129: the app's typed environment variables.
    "env.ts",
    // PRD-151: ignores .fast (build output, flows.db, caught dev mail).
    ".gitignore",
    ".oxlintrc.json",
    "README.md",
    // Carries the [fmt] settings for the app's `format` script (bun fmt).
    "bunfig.toml",
    // PRD-125: the app's name as its fallback title.
    "fast.config.ts",
    "package.json",
    // PRD-128: the icons the app block lists.
    "public/apple-touch-icon.png",
    "public/favicon.ico",
    "public/icon-192.png",
    "public/icon-512.png",
    "public/icon.svg",
    "public/robots.txt",
    "routes/_layout.tsx",
    "routes/about/index.tsx",
    "routes/index.tsx",
    "tsconfig.json",
  ];
  const FULL = [
    ...PLAIN,
    "db/index.ts",
    "db/migrations/0001_init.down.sql",
    "db/migrations/0001_init.sql",
    "db/seed.ts",
    "routes/_ui/button.tsx",
    "routes/_ui/card.tsx",
    "routes/_ui/input.tsx",
    "lib/auth.server.ts",
    "routes/api/auth/sign-in/email.ts",
    "routes/api/auth/sign-up/email.ts",
    "routes/signup.tsx",
    "routes/admin/_middleware.ts",
    "routes/admin/index.tsx",
    "routes/global.css",
    "routes/login.tsx",
    "routes/logout.ts",
    "routes/todos/index.tsx",
    "server/todos.server.ts",
  ];

  for (const [label, flags, expected] of [
    ["plain", ["--no-tailwind", "--no-db", "--no-auth"], PLAIN],
    ["full", ["--tailwind", "--db", "--auth"], FULL],
  ] as const) {
    it(`${label} - same files as before starters`, async () => {
      await runScaffold(tmpDir, "app", [...flags, ...GIT_INSTALL]);
      expect(files(join(tmpDir, "app")).sort()).toEqual([...expected].sort());
    });
  }
});

// ---------------------------------------------------------------------------
// PRD-129: env.ts and .env.example for every combination
// ---------------------------------------------------------------------------
describe("create-fast: env.ts and .env.example (PRD-129)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "create-fast-env-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const COMBINATIONS: { flags: string[]; keys: string[] }[] = [
    { flags: ["--no-db", "--no-auth"], keys: [] },
    { flags: ["--db", "--no-auth"], keys: ["DATABASE_URL"] },
    { flags: ["--no-db", "--auth"], keys: ["DATABASE_URL", "SESSION_SECRET"] },
    { flags: ["--db", "--auth"], keys: ["DATABASE_URL", "SESSION_SECRET"] },
  ];

  for (const { flags, keys } of COMBINATIONS) {
    it(`${flags.join(" ")}: declares ${keys.join(", ") || "no keys"}, and .env.example matches`, async () => {
      await runScaffold(dir, "app", ["--no-tailwind", "--no-git", "--no-install", ...flags]);
      const appDir = join(dir, "app");
      const envTs = readFileSync(join(appDir, "env.ts"), "utf8");
      expect(envTs).toContain('from "@fast/core/env"');
      expect(envTs).toContain("export const env = defineEnv(");
      const example = readFileSync(join(appDir, ".env.example"), "utf8");
      for (const key of ["DATABASE_URL", "SESSION_SECRET"]) {
        expect(new RegExp(`^\\s+${key}:`, "m").test(envTs)).toBe(keys.includes(key));
        expect(example.includes(`\n${key}=\n`)).toBe(keys.includes(key));
      }
      expect(readFileSync(join(appDir, ".gitignore"), "utf8").split("\n")).toContain(".env");

      linkWorkspacePackages(appDir);
      const check = Bun.spawnSync(["bun", CLI, "env", "example", "--check"], { cwd: appDir });
      expect(check.exitCode, check.stdout.toString() + check.stderr.toString()).toBe(0);
    }, 60_000);
  }

  it("--db: the database reads DATABASE_URL through env", async () => {
    await runScaffold(dir, "app", [
      "--no-tailwind",
      "--no-git",
      "--no-install",
      "--db",
      "--no-auth",
    ]);
    const db = readFileSync(join(dir, "app", "db", "index.ts"), "utf8");
    expect(db).toContain('import { env } from "../env";');
    expect(db).toContain("env.DATABASE_URL");
    expect(db).not.toContain("process.env");
  });
});

// ---------------------------------------------------------------------------
// PRD-128: the app block and its icons in every combination
// ---------------------------------------------------------------------------
describe("create-fast: the app block and icon set", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-app-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  const PNG_SIZES: Record<string, number> = {
    "icon-192.png": 192,
    "icon-512.png": 512,
    "apple-touch-icon.png": 180,
  };

  for (const flags of [
    ["--no-tailwind", "--no-db", "--no-auth", "--no-seo"],
    ["--tailwind", "--db", "--auth", "--seo"],
  ]) {
    it(`${flags.join(" ")}: a valid app block named for the app, and every icon it lists`, async () => {
      const { code } = await runScaffold(tmpDir, "my-pwa", [...flags, "--no-git", "--no-install"]);
      expect(code).toBe(0);
      const appDir = join(tmpDir, "my-pwa");
      linkWorkspacePackages(appDir);
      const mod = (await import(join(appDir, "fast.config.ts"))) as { default: unknown };
      const config = validateFastConfig(mod.default, appDir) as {
        app: { name: string; shortName: string; icons: Record<string, string> };
      };
      expect(config.app.name).toBe("my-pwa");
      expect(config.app.shortName).toBe("my-pwa");
      expect(() => checkAppIconFiles(config, appDir)).not.toThrow();
      expect(Object.keys(config.app.icons).sort()).toEqual(["apple", "png192", "png512", "svg"]);
      for (const [file, size] of Object.entries(PNG_SIZES)) {
        const png = readFileSync(join(appDir, "public", file));
        expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
      }
      expect(readFileSync(join(appDir, "public", "icon.svg"), "utf8")).toStartWith("<svg");
      expect(readFileSync(join(appDir, "README.md"), "utf8")).toContain("## Installable app");
    });
  }

  it("the blog starter ships the block and the icons", async () => {
    const blog = join(REPO_ROOT, "apps", "starters", "blog");
    const mod = (await import(join(blog, "fast.config.ts"))) as { default: unknown };
    const config = validateFastConfig(mod.default, blog) as { app: { name: string } };
    expect(config.app.name).toBe("Blog");
    expect(() => checkAppIconFiles(config, blog)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// PRD-127: "Set up SEO?"
// ---------------------------------------------------------------------------
describe("create-fast: --seo and --no-seo", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-seo-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("--seo writes the seo block and origin placeholders, og.png, and drops robots.txt", async () => {
    const { code } = await runScaffold(tmpDir, "my-site", [...BASE, "--seo"]);
    expect(code).toBe(0);
    const appDir = join(tmpDir, "my-site");
    const config = readFileSync(join(appDir, "fast.config.ts"), "utf8");
    expect(config).toContain('server: { origin: "https://example.com" }');
    expect(config).toContain("// TODO: your site's public URL");
    expect(config).toContain('description: "TODO: one sentence about my-site"');
    expect(config).toContain('image: "/og.png"');
    const png = readFileSync(join(appDir, "public", "og.png"));
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(existsSync(join(appDir, "public", "robots.txt"))).toBe(false);
  });

  it("--no-seo writes neither, and keeps the template's robots.txt", async () => {
    await runScaffold(tmpDir, "app", [...BASE, "--no-seo"]);
    const appDir = join(tmpDir, "app");
    const config = readFileSync(join(appDir, "fast.config.ts"), "utf8");
    expect(config).not.toContain("seo:");
    expect(config).not.toContain("server: {");
    expect(existsSync(join(appDir, "public", "og.png"))).toBe(false);
    expect(existsSync(join(appDir, "public", "robots.txt"))).toBe(true);
  });

  it("is on by default under --yes", async () => {
    await runScaffold(tmpDir, "app", ["--yes", "--no-git", "--no-install"]);
    expect(readFileSync(join(tmpDir, "app", "fast.config.ts"), "utf8")).toContain("seo: {");
  });
});

describe("create-fast: --auth keeps the admin page out of the sitemap", () => {
  for (const styling of ["--tailwind", "--no-tailwind"]) {
    it(`${styling}: the admin page exports sitemap = false`, () => {
      const dir = styling === "--tailwind" ? "auth-tailwind" : "auth";
      const page = readFileSync(
        join(import.meta.dir, "..", "templates", dir, "routes", "admin", "index.tsx"),
        "utf8",
      );
      expect(page).toContain("export const sitemap = false;");
    });
  }
});

// ---------------------------------------------------------------------------
// PRD-130: "Add deployment files (Dockerfile, CI)?"
// ---------------------------------------------------------------------------
describe("create-fast: --deploy and --no-deploy", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-deploy-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  async function configOf(appDir: string): Promise<{ server?: Record<string, unknown> }> {
    linkWorkspacePackages(appDir);
    const mod = (await import(join(appDir, "fast.config.ts"))) as { default: unknown };
    return validateFastConfig(mod.default, appDir) as { server?: Record<string, unknown> };
  }

  it("--deploy writes the Dockerfile and .dockerignore, and sets server.health", async () => {
    const { code } = await runScaffold(tmpDir, "shipit", [...BASE, "--deploy"]);
    expect(code).toBe(0);
    const appDir = join(tmpDir, "shipit");
    const dockerfile = readFileSync(join(appDir, "Dockerfile"), "utf8");
    expect(dockerfile).toContain(`ARG BUN_VERSION=${Bun.version}`);
    expect(dockerfile).toContain("FROM oven/bun:$BUN_VERSION AS build");
    expect(dockerfile).toContain("FROM oven/bun:$BUN_VERSION-slim AS runtime");
    expect(dockerfile).not.toContain(":latest");
    expect(dockerfile).toContain("RUN bun install --frozen-lockfile\n");
    expect(dockerfile).toContain("COPY --from=build /app ./");
    expect(dockerfile).toContain("RUN bun node_modules/.bin/fast build");
    expect(dockerfile).toContain("USER bun");
    expect(dockerfile).toMatch(/HEALTHCHECK .*\n {2}CMD \["bun", "-e", ".*\/healthz/);
    expect(dockerfile).toContain('CMD ["bun", "node_modules/.bin/fast", "start"]');
    // PRD-159: autopatch's patch releases survive a restart on a volume the app's user owns.
    expect(dockerfile).toContain("RUN mkdir -p .fast/patches && chown -R bun:bun .fast");
    expect(dockerfile).toContain("-v shipit-patches:/app/.fast/patches");
    // The runtime runs Fast from node_modules (PRD-159), so the CLI is a dependency: a
    // production install keeps it.
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(Object.keys(pkg.dependencies)).toEqual(
      expect.arrayContaining(["@fast/cli", "@fast/core", "@fast/compiler"]),
    );
    expect(Object.keys(pkg.devDependencies ?? {}).filter((n) => n.startsWith("@fast/"))).toEqual(
      [],
    );
    // Env is a run-time input: no .env is copied and no secret is set.
    expect(dockerfile).not.toMatch(/COPY .*\.env/);
    expect(dockerfile).not.toContain("DATABASE_URL");
    const ignore = readFileSync(join(appDir, ".dockerignore"), "utf8").split("\n");
    for (const line of ["**/.env", "**/.env.*", "**/.git", "**/node_modules", ".fast", "**/*.db"]) {
      expect(ignore).toContain(line);
    }
    const config = await configOf(appDir);
    expect(config.server).toEqual({ health: "/healthz" });
    const readme = readFileSync(join(appDir, "README.md"), "utf8");
    expect(readme).toContain("## Deploy");
    expect(readme).toContain("docker run -p 3000:3000 --env-file .env shipit");
  });

  it("from a local release: the build is handed the releases folder the deps point into", async () => {
    await runScaffold(tmpDir, "shipit", [...BASE, "--deploy"]);
    const dockerfile = readFileSync(join(tmpDir, "shipit", "Dockerfile"), "utf8");
    const releases = join(FIXTURE_HOME, "releases");
    expect(dockerfile).toContain(
      `docker build --build-context fast-releases=${releases} -t shipit .`,
    );
    expect(dockerfile).toContain(`COPY --from=fast-releases . ${releases}/`);
    const pkg = JSON.parse(readFileSync(join(tmpDir, "shipit", "package.json"), "utf8"));
    expect(pkg.dependencies["@fast/core"]).toStartWith(`file:${releases}/`);
  });

  it("inside the repo: no releases context", async () => {
    const app = repoApp("create-fast-deploy");
    await runScaffold(app.cwd, app.name, [...BASE, "--deploy"]);
    const dockerfile = readFileSync(join(app.dir, "Dockerfile"), "utf8");
    rmSync(app.dir, { recursive: true, force: true });
    expect(dockerfile).not.toContain("fast-releases");
  });

  it("--db --deploy: the database on a volume at /app/data, owned by the app's user", async () => {
    await runScaffold(tmpDir, "shipit", [
      "--no-tailwind",
      "--db",
      "--no-auth",
      "--no-git",
      "--no-install",
      "--deploy",
    ]);
    const dockerfile = readFileSync(join(tmpDir, "shipit", "Dockerfile"), "utf8");
    expect(dockerfile).toContain("ENV DATABASE_URL=/app/data/app.db");
    expect(dockerfile).toContain("RUN mkdir -p /app/data && chown bun:bun /app/data");
    expect(dockerfile).toContain("-v shipit-data:/app/data");
    expect(readFileSync(join(tmpDir, "shipit", "README.md"), "utf8")).toContain("fast db:migrate");
  });

  it("--seo --deploy: origin and health in one server block", async () => {
    await runScaffold(tmpDir, "shipit", [...BASE, "--seo", "--deploy"]);
    const appDir = join(tmpDir, "shipit");
    const source = readFileSync(join(appDir, "fast.config.ts"), "utf8");
    expect(source).toContain("// TODO: your site's public URL");
    expect(source.match(/server:/g)?.length).toBe(1);
    expect((await configOf(appDir)).server).toEqual({
      origin: "https://example.com",
      health: "/healthz",
    });
  });

  it("--no-deploy writes none of the files and no health route", async () => {
    await runScaffold(tmpDir, "app", [...BASE, "--no-deploy"]);
    const appDir = join(tmpDir, "app");
    for (const file of ["Dockerfile", ".dockerignore", ".github"]) {
      expect(existsSync(join(appDir, file))).toBe(false);
    }
    expect(readFileSync(join(appDir, "fast.config.ts"), "utf8")).not.toContain("health");
    expect(readFileSync(join(appDir, "README.md"), "utf8")).not.toContain("## Deploy");
  });

  it("is on by default under --yes", async () => {
    await runScaffold(tmpDir, "app", ["--yes", "--no-git", "--no-install"]);
    expect(existsSync(join(tmpDir, "app", "Dockerfile"))).toBe(true);
  });

  it("--template --deploy: the starter gets the files and the health route", async () => {
    const starters = join(tmpDir, "starters");
    writeStarter(starters, "blog");
    const { code, output } = await runWithStarters(tmpDir, starters, [
      "app",
      "--template",
      "blog",
      "--no-git",
      "--no-install",
      "--deploy",
    ]);
    expect(code, output).toBe(0);
    const appDir = join(tmpDir, "app");
    // The fixture starter has db:migrate, so its database goes on the volume.
    expect(readFileSync(join(appDir, "Dockerfile"), "utf8")).toContain("/app/data");
    expect(existsSync(join(appDir, ".dockerignore"))).toBe(true);
    expect((await configOf(appDir)).server).toEqual({ health: "/healthz" });
    expect(readFileSync(join(appDir, "README.md"), "utf8")).toContain("## Deploy");
  }, 60_000);
});

describe("create-fast: --deploy writes a GitHub Actions workflow", () => {
  let tmpDir: string;
  let workflow: string;
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-ci-"));
    await runScaffold(tmpDir, "shipit", [...BASE, "--deploy"]);
    workflow = readFileSync(join(tmpDir, "shipit", ".github", "workflows", "ci.yml"), "utf8");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("runs on push and pull request with read-only permissions", () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {2}pull_request:\n/m);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(workflow).toContain("persist-credentials: false");
  });

  it("pins every action to a commit and Bun to the version the app was created with", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1] ?? "");
    expect(uses.length).toBe(2);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(workflow).toContain(`bun-version: ${Bun.version}`);
  });

  it("installs frozen, lints, builds, type-checks, and tests when there are tests", () => {
    const steps = [
      "bun install --frozen-lockfile",
      "bun run lint",
      "bun run build",
      "bunx tsc --noEmit",
      "bun test",
    ];
    const at = steps.map((step) => workflow.indexOf(step));
    expect(at.every((index) => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(workflow).toContain("git ls-files");
  });

  it("from a local release: says the runner cannot install the file: deps", () => {
    expect(workflow).toContain("local release tarballs");
  });

  it("the scripts it runs exist in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(tmpDir, "shipit", "package.json"), "utf8"));
    for (const script of workflow.matchAll(/bun run (\S+)/g)) {
      expect(pkg.scripts[script[1] ?? ""]).toBeDefined();
    }
  });
});

describe("create-fast: the blog starter opens DATABASE_URL", () => {
  it("db/index.ts reads env.DATABASE_URL, which env.ts declares", () => {
    const blog = join(REPO_ROOT, "apps", "starters", "blog");
    expect(readFileSync(join(blog, "db", "index.ts"), "utf8")).toContain("env.DATABASE_URL ??");
    expect(readFileSync(join(blog, "env.ts"), "utf8")).toContain("DATABASE_URL: string()");
  });
});
