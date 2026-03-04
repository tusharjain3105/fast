#!/usr/bin/env bun
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import kleur from "kleur";
import { parseArgs } from "util";

const { positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    template: { type: "string" },
  },
  strict: false,
});

const projectName = positionals[0];

if (!projectName) {
  console.log(kleur.red("Please specify a project name:"));
  console.log(kleur.cyan("  bun create fast my-app"));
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

    // Use local paths for dependencies if we can find them
    const monorepoRoot = join(import.meta.dir, "../..");
    const corePath = join(monorepoRoot, "packages/core");
    const compilerPath = join(monorepoRoot, "packages/compiler");
    const cliPath = join(monorepoRoot, "packages/cli");

    pkg.dependencies["@fast/core"] = `file:${corePath}`;
    pkg.dependencies["@fast/compiler"] = `file:${compilerPath}`;
    pkg.dependencies["@fast/cli"] = `file:${cliPath}`;
    // Remove the generic 'fast' dependency which doesn't exist yet
    delete pkg.dependencies["fast"];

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
