// PRD-154 step 5: the terminal runs whose output must stay byte-for-byte what it was before the
// "Build in Studio or in the terminal?" question. fixtures/terminal-runs.json holds what the code
// before that change printed for each.

import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { type Answer, answerPrompts } from "./answer-prompts";
import { writeStarter } from "./starter-fixture";

export const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
export const CREATE_FAST = join(REPO_ROOT, "packages", "create-fast", "index.ts");
const VERSION = (
  JSON.parse(readFileSync(join(REPO_ROOT, "packages", "create-fast", "package.json"), "utf8")) as {
    version: string;
  }
).version;

export interface TerminalRun {
  id: string;
  args: string[];
  /** Typed into prompts, each once its question is drawn. */
  answers: Answer[];
}

export const TERMINAL_RUNS: TerminalRun[] = [
  {
    id: "flags",
    args: ["--no-tailwind", "--db", "--auth", "--seo", "--deploy", "--no-git", "--no-install"],
    answers: [],
  },
  { id: "yes", args: ["--yes", "--no-git", "--no-install"], answers: [] },
  // Styling, the admin area, SEO and deploy asked; Enter on each.
  {
    id: "prompts",
    args: ["--db", "--no-git", "--no-install"],
    answers: [
      { question: "Styling", keys: "\n" },
      { question: "Add email and password accounts with SQLite", keys: "\n" },
      { question: "Set up SEO?", keys: "\n" },
      { question: "Add deployment files", keys: "\n" },
    ],
  },
  // How to start, then which template: Enter on each.
  {
    id: "template",
    args: ["--no-git", "--no-install", "--no-deploy"],
    answers: [
      { question: "How do you want to start?", keys: "\n" },
      { question: "Which template?", keys: "\n" },
    ],
  },
];

export interface Recorded {
  code: number;
  stdout: string;
  /** Path to the sha-256 of the content, with the run's temp paths replaced. */
  files: Record<string, string>;
}

/** A FAST_HOME holding a release record for this version; nothing installs from it. */
export function fixtureHome(): string {
  const home = mkdtempSync(join(tmpdir(), "fast-entry-home-"));
  const dir = join(home, "releases", VERSION);
  mkdirSync(dir, { recursive: true });
  const tarballs = Object.fromEntries(
    ["core", "cli", "compiler", "session", "auth", "cache"].map((pkg) => [
      `@fast/${pkg}`,
      join(dir, `fast-${pkg}-${VERSION}.tgz`),
    ]),
  );
  tarballs["create-fast"] = join(dir, `create-fast-${VERSION}.tgz`);
  const release = JSON.stringify({ version: VERSION, tarballs });
  writeFileSync(join(dir, "release.json"), release);
  writeFileSync(join(home, "releases", "latest.json"), release);
  return home;
}

export function fixtureStarters(root: string): string {
  const starters = join(root, "starters");
  writeStarter(starters, "blog");
  writeStarter(starters, "chat", { title: "Chat", description: "Rooms and presence." });
  return starters;
}

function normalize(text: string, swaps: [string, string][]): string {
  let out = text;
  for (const [from, to] of swaps) out = out.replaceAll(from, to);
  return out;
}

function digest(dir: string, swaps: [string, string][], prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(out, digest(dir, swaps, rel));
    else {
      const text = normalize(readFileSync(join(dir, rel), "latin1"), swaps);
      out[rel] = createHash("sha256").update(text, "latin1").digest("hex");
    }
  }
  return out;
}

/** Runs create-fast with piped stdin, so it is not a terminal session. */
export async function record(
  run: TerminalRun,
  options: { extraArgs?: string[]; env?: Record<string, string> } = {},
): Promise<Recorded> {
  const work = mkdtempSync(join(tmpdir(), "fast-entry-run-"));
  const home = fixtureHome();
  const starters = fixtureStarters(work);
  const cwd = join(work, "cwd");
  mkdirSync(cwd);
  const proc = Bun.spawn(["bun", CREATE_FAST, "app", ...run.args, ...(options.extraArgs ?? [])], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      FAST_HOME: home,
      FAST_STARTERS_DIR: starters,
      NO_COLOR: "1",
      ...options.env,
    },
  });
  const [stdout, stderr] = await Promise.all([
    answerPrompts(proc.stdout, proc.stdin, run.answers, { end: true }),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  // Real paths first: macOS's /var is /private/var, and process.cwd() gives the real one.
  const swaps: [string, string][] = [
    [realpathSync(home), "<HOME>"],
    [home, "<HOME>"],
    [realpathSync(cwd), "<CWD>"],
    [cwd, "<CWD>"],
  ];
  let files: Record<string, string> = {};
  try {
    files = digest(join(cwd, "app"), swaps);
  } catch {
    files = {};
  }
  // The templates' sync notice depends on the release, not on this change: drop it and the
  // blank line printed after it.
  const text = normalize(`${stdout}${stderr}`, swaps).replace(
    /^create-fast templates were last synced[^\n]*\n\n/m,
    "",
  );
  return { code, stdout: text, files };
}
