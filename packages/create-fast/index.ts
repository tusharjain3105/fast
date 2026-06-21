#!/usr/bin/env bun
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import kleur from "kleur";
import prompts from "prompts";

const { positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    template: { type: "string" },
  },
  strict: false,
});

let projectName = positionals[0] as string | undefined;

// No name given on the command line — prompt for it interactively.
if (!projectName) {
  const response = await prompts({
    type: "text",
    name: "name",
    message: "What is your project named?",
    initial: "my-fast-app",
    validate: (value: string) => (value.trim().length > 0 ? true : "Project name is required"),
  });
  projectName = (response.name as string | undefined)?.trim();
}

// Still empty (prompt cancelled with Ctrl+C, or blank) — abort cleanly.
if (!projectName) {
  console.log(kleur.red("\nAborted — a project name is required."));
  process.exit(1);
}

const targetDir = join(process.cwd(), projectName);
const templateDir = join(import.meta.dir, "templates", "base");

console.log(kleur.blue(`\n⚡ Creating a new Fast project in ${kleur.bold(targetDir)}...\n`));

async function scaffold() {
  try {
    await mkdir(targetDir, { recursive: true });
    await cp(templateDir, targetDir, { recursive: true });

    // Update package.json name and dependencies
    const pkgPath = join(targetDir, "package.json");
    const pkg = JSON.parse(await Bun.file(pkgPath).text());
    pkg.name = projectName;

    // Use workspace:* for monorepo packages
    pkg.dependencies["@fast/core"] = "workspace:*";
    pkg.dependencies["@fast/compiler"] = "workspace:*";
    pkg.dependencies["@fast/cli"] = "workspace:*";

    // Remove the generic 'fast' dependency which doesn't exist yet
    delete pkg.dependencies.fast;

    // Update scripts to use local cli
    pkg.scripts.dev = "fast dev";
    pkg.scripts.build = "fast build";
    pkg.scripts.start = "fast start";

    await writeFile(pkgPath, JSON.stringify(pkg, null, 2));

    console.log(kleur.green("✨ Project created successfully!"));
    console.log(`\nNext steps:\n`);
    console.log(kleur.cyan(`  cd ${projectName}`));
    console.log(kleur.cyan(`  bun install`));
    console.log(kleur.cyan(`  bun fast dev`));
    console.log("\nHappy coding!\n");
  } catch (err) {
    console.error(kleur.red("\nFailed to create project:"), err);
    process.exit(1);
  }
}

scaffold();
