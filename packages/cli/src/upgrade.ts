import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import kleur from "kleur";

import { type PackageManifest, readLatestRelease, upgradeManifest } from "./releases";

/** `fast upgrade`: repoint an app's @fast tarball dependencies at the newest release. */
export async function runUpgrade(projectDir: string): Promise<void> {
  const manifestPath = join(projectDir, "package.json");
  if (!existsSync(manifestPath)) {
    console.error(kleur.red(`No package.json in ${projectDir}.`));
    process.exit(1);
  }
  const latest = readLatestRelease();
  if (latest === null) {
    console.error(
      kleur.red("No local Fast release found. Make one from the Fast repo: bun run release minor"),
    );
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PackageManifest;
  const result = upgradeManifest(manifest, latest);
  if (result.kind === "workspace") {
    console.log(
      "This app uses workspace:* dependencies, so it already runs the Fast checkout. Nothing to upgrade.",
    );
    return;
  }
  if (result.kind === "missing") {
    console.error(
      kleur.red(`Release v${latest.version} has no tarball for ${result.packages.join(", ")}.`),
    );
    process.exit(1);
  }
  if (result.changed.length === 0) {
    console.log(`Already on Fast v${latest.version}.`);
    return;
  }

  writeFileSync(manifestPath, `${JSON.stringify(result.manifest, null, 2)}\n`);
  console.log(kleur.blue(`Upgrading to Fast v${latest.version}...`));
  const install = Bun.spawn(["bun", "install"], {
    cwd: projectDir,
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await install.exited) !== 0) {
    console.error(kleur.red("bun install failed. package.json already points at the new release."));
    process.exit(1);
  }
  console.log(kleur.green(`Now on Fast v${latest.version}.`));
}
