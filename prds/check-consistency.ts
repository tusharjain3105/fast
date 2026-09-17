// Cross-checks the promise documents against each other.
//
// docs/README.md tells readers every gap line is closed by a PRD in the roadmap,
// and that a PRD is not done until it deletes its own line. That is a claim with
// no test behind it, and it went wrong four times in one day: a gap published
// with no PRD to close it, a PRD section missing from the dependency graph, a
// table whose prose counted two rows while three sat under it.
//
// This catches the mechanical half. It cannot catch a sentence that is merely
// untrue about the code, which was the other half.
//
// Run: bun run prds:check

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const PRD_DIR = import.meta.dir;
const ROOT = join(PRD_DIR, "..");
const ROADMAP = join(PRD_DIR, "ROADMAP-gap-closure.md");
const DOCS_README = join(ROOT, "docs", "README.md");

interface Failure {
  readonly where: string;
  readonly what: string;
}

function referenced(source: string): Set<string> {
  return new Set(source.match(/PRD-\d+/g) ?? []);
}

/** The `### PRD-NN ...` headings, which are where a PRD is actually specified. */
function sections(roadmap: string): Set<string> {
  const found = new Set<string>();
  for (const line of roadmap.split("\n")) {
    const match = /^###\s+(PRD-\d+)\b/.exec(line);
    if (match?.[1] !== undefined) found.add(match[1]);
  }
  return found;
}

/** The fenced block under "## Dependency order", which is the graph readers trust. */
function dependencyBlock(roadmap: string): string {
  const heading = roadmap.indexOf("## Dependency order");
  if (heading === -1) return "";
  const open = roadmap.indexOf("```", heading);
  const close = roadmap.indexOf("```", open + 3);
  return open === -1 || close === -1 ? "" : roadmap.slice(open, close);
}

/** Bullet lines under "## Known gaps", which is the published promise. */
function gapLines(readme: string): string[] {
  const heading = readme.indexOf("## Known gaps");
  if (heading === -1) return [];
  const rest = readme.slice(heading);
  const next = rest.indexOf("\n## ", 1);
  return (next === -1 ? rest : rest.slice(0, next))
    .split("\n")
    .filter((line) => line.startsWith("- "));
}

async function shippedPrdNumbers(): Promise<Set<string>> {
  const entries = await readdir(PRD_DIR, { withFileTypes: true });
  const found = new Set<string>();
  for (const entry of entries) {
    const match = /^prd-(\d+)-/.exec(entry.name);
    if (entry.isDirectory() && match?.[1] !== undefined) {
      found.add(`PRD-${Number.parseInt(match[1], 10)}`);
    }
  }
  return found;
}

async function main(): Promise<void> {
  const roadmap = await readFile(ROADMAP, "utf8");
  const readme = await readFile(DOCS_README, "utf8");
  const shipped = await shippedPrdNumbers();
  const specified = sections(roadmap);
  const graph = dependencyBlock(roadmap);
  const failures: Failure[] = [];

  // 1. Every PRD the roadmap names is either specified in it or already shipped.
  for (const prd of referenced(roadmap)) {
    if (!specified.has(prd) && !shipped.has(prd)) {
      failures.push({
        where: "ROADMAP-gap-closure.md",
        what: `names ${prd}, which has neither a "### ${prd}" section nor a prds/ directory`,
      });
    }
  }

  // 2. Every PRD the roadmap specifies appears in the dependency graph. A PRD
  //    missing from the graph is one nothing can be sequenced against.
  for (const prd of specified) {
    if (!graph.includes(prd)) {
      failures.push({
        where: "ROADMAP-gap-closure.md",
        what: `specifies ${prd} but the dependency order block leaves it out`,
      });
    }
  }

  // 2b. Prerequisites, in two parts, because they are two different claims.
  //
  //      Every "needs ..." line asserts that the PRDs it names must land first,
  //      so those have to exist. Only a line carrying "everything above"
  //      additionally asserts completeness, and that rule belongs to PRD-56
  //      alone: it freezes the public surface, with PRD-57 publishing right
  //      after. Applying completeness to every "needs" line told a PRD with one
  //      narrow prerequisite to name nine it does not have, and the only way to
  //      silence that is to write a dependency list that is false. A check that
  //      pressures the document into lying is worse than no check.
  for (const line of graph.split("\n")) {
    // Strip the tree drawing first. A child line starts with a branch character,
    // so matching on the raw line skipped every indented PRD and left their
    // prerequisites unchecked. Found by a teeth check, not by reading.
    const owner = /^(PRD-\d+)/.exec(line.replace(/^[\s|├└─│]+/u, ""))?.[1];
    if (owner === undefined || !/\bneeds\b/.test(line)) continue;

    // Only the text after "needs", so the owner's own number at the line start
    // is not read as one of its prerequisites. Numbers are bare there
    // ("needs 47-55, 58"), which is what defeated the first version of this.
    const clause = line.slice(line.search(/\bneeds\b/));
    const listed = new Set<string>();
    for (const [, from, to] of clause.matchAll(/(\d+)\s*(?:-|to|through)\s*(\d+)/g)) {
      const start = Number.parseInt(from ?? "", 10);
      const end = Number.parseInt(to ?? "", 10);
      for (let n = start; n <= end; n += 1) listed.add(`PRD-${n}`);
    }
    for (const [, n] of clause.matchAll(/\b(\d+)\b/g)) listed.add(`PRD-${n}`);

    for (const prd of listed) {
      if (!specified.has(prd) && !shipped.has(prd)) {
        failures.push({
          where: "ROADMAP-gap-closure.md",
          what: `${owner} lists ${prd} as a prerequisite, and no such PRD is specified or shipped`,
        });
      }
    }

    if (!/everything above/i.test(clause)) continue;

    // Anything below this line in the graph is sequenced after it.
    const after = new Set(referenced(graph.slice(graph.indexOf(line) + line.length)));
    for (const prd of specified) {
      if (prd === owner || listed.has(prd) || after.has(prd)) continue;
      failures.push({
        where: "ROADMAP-gap-closure.md",
        what: `${owner} claims to need everything above it but does not name ${prd}`,
      });
    }
  }

  // 3. Every PRD the published gap list names exists. docs/README.md is the
  //    promise; a gap pointing at a PRD that does not exist is a promise nothing
  //    holds.
  for (const line of gapLines(readme)) {
    for (const prd of referenced(line)) {
      if (!specified.has(prd) && !shipped.has(prd)) {
        failures.push({
          where: "docs/README.md",
          what: `a gap line names ${prd}, which is specified nowhere: ${line.slice(0, 70)}...`,
        });
      }
    }
  }

  // 4. A gap line that survives in docs/README.md for a PRD marked done in the
  //    roadmap is the exact failure the rule in that file describes.
  for (const line of gapLines(readme)) {
    for (const prd of referenced(line)) {
      const row = roadmap.split("\n").find((r) => r.includes(prd) && r.startsWith("|"));
      if (row !== undefined && /\bdone\b/i.test(row)) {
        failures.push({
          where: "docs/README.md",
          what: `still lists a gap for ${prd}, which the roadmap marks done: ${line.slice(0, 70)}...`,
        });
      }
    }
  }

  if (failures.length === 0) {
    console.log(
      `Promise documents agree: ${specified.size} PRDs specified, ${gapLines(readme).length} gaps published.`,
    );
    return;
  }

  console.error(`${failures.length} inconsistency(ies):\n`);
  for (const failure of failures) console.error(`  ${failure.where}: ${failure.what}`);
  process.exit(1);
}

await main();
