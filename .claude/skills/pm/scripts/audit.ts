// Mechanical half of the PM sync audit. Judgment checks (PRD vs code, PRD vs PRD)
// are done by subagents; this covers what a script can prove.
//
// Run: bun run .claude/skills/pm/scripts/audit.ts            full audit, exit 1 on drift
//      bun run .claude/skills/pm/scripts/audit.ts next-number print the next free PRD number

import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const PRDS = join(ROOT, "prds");
const MAX_TASKS = 5;

interface Task {
  readonly category?: unknown;
  readonly description?: unknown;
  readonly steps?: unknown;
  readonly passes?: unknown;
}

interface Prd {
  readonly slug: string;
  readonly number: number;
  readonly spec: "prd.md" | "SPEC.md" | null;
  readonly tasks: Task[] | null;
  readonly hasNote: boolean;
}

type Finding = { readonly where: string; readonly what: string };

function run(cmd: string[]): { code: number; out: string } {
  // A git hook exports GIT_DIR and friends; drop them so git reads ROOT, not the hook's repo.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const proc = Bun.spawnSync(cmd, { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
  return { code: proc.exitCode, out: `${proc.stdout.toString()}${proc.stderr.toString()}` };
}

async function loadPrds(): Promise<Prd[]> {
  const entries = await readdir(PRDS, { withFileTypes: true });
  const prds: Prd[] = [];
  for (const entry of entries) {
    const match = /^prd-(\d+)-/.exec(entry.name);
    if (!entry.isDirectory() || match?.[1] === undefined) continue;
    const dir = join(PRDS, entry.name);
    const spec = existsSync(join(dir, "prd.md"))
      ? "prd.md"
      : existsSync(join(dir, "SPEC.md"))
        ? "SPEC.md"
        : null;
    let tasks: Task[] | null = null;
    try {
      const parsed: unknown = JSON.parse(await readFile(join(dir, "prd.json"), "utf8"));
      tasks = Array.isArray(parsed) ? (parsed as Task[]) : null;
    } catch {
      tasks = null;
    }
    prds.push({
      slug: entry.name,
      number: Number(match[1]),
      spec,
      tasks,
      hasNote: existsSync(join(dir, "solution-note.md")),
    });
  }
  return prds.sort((a, b) => a.number - b.number);
}

function isComplete(prd: Prd): boolean {
  return prd.tasks !== null && prd.tasks.length > 0 && prd.tasks.every((t) => t.passes === true);
}

// Shape rules (categories, five-task cap) bind open PRDs, which can still be fixed.
// Shipped PRDs that broke them are history: counted, not listed, so new drift stays visible.
// Solution notes are required of every shipped prd.md PRD; SPEC.md ones predate the rule.
function completeness(prds: Prd[]): { findings: Finding[]; historical: number } {
  const findings: Finding[] = [];
  let historical = 0;
  for (const prd of prds) {
    const where = prd.slug;
    if (prd.spec === null) findings.push({ where, what: "no prd.md or SPEC.md" });
    if (prd.tasks === null) {
      findings.push({ where, what: "prd.json missing, unparseable, or not an array" });
      continue;
    }
    if (isComplete(prd)) {
      if (prd.spec === "prd.md" && !prd.hasNote)
        findings.push({ where, what: "all tasks pass but no solution-note.md" });
      if (shapeProblems(prd.tasks).length > 0) historical++;
      continue;
    }
    for (const what of shapeProblems(prd.tasks)) findings.push({ where, what });
    if (prd.hasNote && prd.tasks.every((t) => t.passes !== true))
      findings.push({ where, what: "solution-note.md exists but no task passes" });
  }
  return { findings, historical };
}

function shapeProblems(tasks: Task[]): string[] {
  const problems: string[] = [];
  if (tasks.length > MAX_TASKS) problems.push(`${tasks.length} tasks, max is ${MAX_TASKS}`);
  tasks.forEach((task, index) => {
    const n = index + 1;
    if (task.category !== "functional" && task.category !== "non-functional")
      problems.push(`task ${n}: category is not functional|non-functional`);
    if (typeof task.description !== "string" || task.description === "")
      problems.push(`task ${n}: empty description`);
    if (!Array.isArray(task.steps) || task.steps.length === 0) problems.push(`task ${n}: no steps`);
    if (typeof task.passes !== "boolean") problems.push(`task ${n}: passes is not a boolean`);
  });
  return problems;
}

async function markdownFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) out.push(join(entry.parentPath, entry.name));
  }
  return out;
}

// A number is taken if a folder uses it, any PRD text mentions it (roadmaps reserve
// ranges in prose), or another local branch has a folder with it.
async function claimedNumbers(prds: Prd[]): Promise<Set<number>> {
  const claimed = new Set(prds.map((p) => p.number));
  for (const file of await markdownFiles(PRDS)) {
    for (const m of (await readFile(file, "utf8")).matchAll(/PRD-(\d+)/g))
      claimed.add(Number(m[1]));
  }
  const branches = run(["git", "for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  for (const branch of branches.out.split("\n").filter(Boolean)) {
    const tree = run(["git", "ls-tree", "--name-only", branch, "prds/"]);
    for (const m of tree.out.matchAll(/prds\/prd-(\d+)-/g)) claimed.add(Number(m[1]));
  }
  return claimed;
}

async function nextNumber(prds: Prd[]): Promise<number> {
  // Never fill a gap: gaps are usually reservations whose PRD text lives on another branch.
  return Math.max(...(await claimedNumbers(prds))) + 1;
}

// check-consistency.ts only covers ROADMAP-gap-closure.md. Every roadmap's PRD
// references must resolve to a folder or a "### PRD-NN" section somewhere.
async function roadmapRefs(prds: Prd[]): Promise<Finding[]> {
  const files = (await readdir(PRDS)).filter((f) => /^ROADMAP-.*\.md$/.test(f));
  // A PRD whose folder lives on another local branch (work in flight) is specified too.
  const specified = new Set(prds.map((p) => p.number));
  const branches = run(["git", "for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  for (const branch of branches.out.split("\n").filter(Boolean)) {
    const tree = run(["git", "ls-tree", "--name-only", branch, "prds/"]);
    for (const m of tree.out.matchAll(/prds\/prd-(\d+)-/g)) specified.add(Number(m[1]));
  }
  for (const file of await markdownFiles(PRDS)) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(/^#{2,4}\s+PRD-(\d+)\b/gm)) specified.add(Number(m[1]));
    // A series owner (PRD-70) plans later PRDs as "| order | NN | scope |" rows in its Roadmap table.
    for (const m of text.matchAll(/^\|\s*\d+\s*\|\s*(\d+)\s*\|/gm)) specified.add(Number(m[1]));
  }
  const findings: Finding[] = [];
  for (const file of files) {
    const text = await readFile(join(PRDS, file), "utf8");
    const refs = new Set([...text.matchAll(/PRD-(\d+)/g)].map((m) => Number(m[1])));
    for (const n of refs) {
      if (!specified.has(n))
        findings.push({ where: file, what: `names PRD-${n}, which has no folder and no section` });
    }
  }
  return findings;
}

function print(title: string, findings: Finding[]): void {
  console.log(`\n## ${title}: ${findings.length === 0 ? "clean" : `${findings.length} issue(s)`}`);
  for (const f of findings) console.log(`- ${f.where}: ${f.what}`);
}

async function main(): Promise<void> {
  const prds = await loadPrds();
  if (process.argv[2] === "next-number") {
    console.log(await nextNumber(prds));
    return;
  }

  const check = run(["bun", "run", "prds:check"]);
  const checkFindings: Finding[] =
    check.code === 0 ? [] : [{ where: "bun run prds:check", what: check.out.trim() }];
  const { findings: complete, historical } = completeness(prds);
  const roadmaps = await roadmapRefs(prds);
  const open = prds.filter((p) => !isComplete(p));

  console.log("# PRD mechanical audit");
  print("prds:check (gap-closure roadmap, docs gaps, INDEX.md)", checkFindings);
  print("Completeness (spec file, prd.json shape, task cap, solution notes)", complete);
  console.log(
    `  (${historical} shipped PRDs break the shape rules from before they existed, not listed)`,
  );
  print("Roadmap references (all ROADMAP-*.md)", roadmaps);
  console.log(`\n## Open PRDs (${open.length}): need the judgment checks`);
  for (const p of open) {
    const done = p.tasks?.filter((t) => t.passes === true).length ?? 0;
    console.log(`- ${p.slug}: ${done}/${p.tasks?.length ?? 0} tasks`);
  }
  console.log(`\nNext free PRD number: ${await nextNumber(prds)}`);

  const drift = checkFindings.length + complete.length + roadmaps.length;
  console.log(`\nMechanical verdict: ${drift === 0 ? "IN SYNC" : `OUT OF SYNC (${drift})`}`);
  console.log("Judgment checks (PRD vs code, PRD vs PRD) are not covered by this script.");
  process.exit(drift === 0 ? 0 : 1);
}

await main();
