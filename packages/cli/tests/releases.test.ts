// PRD-61 tasks 2 and 3: local releases and the update notice.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  bumpVersion,
  compareVersions,
  fastHome,
  isolatedGitEnv,
  nextChangelog,
  readLatestRelease,
  readRelease,
  runRelease,
  shouldCheckForUpdate,
  updateNotice,
  upgradeManifest,
} from "../src/releases";

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------
describe("releases — versions", () => {
  it("compares numerically, not as strings", () => {
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.1.0", "0.1.1")).toBeLessThan(0);
  });

  it("bumps patch, minor and major, resetting the lower parts", () => {
    expect(bumpVersion("0.0.1", "patch")).toBe("0.0.2");
    expect(bumpVersion("0.3.4", "minor")).toBe("0.4.0");
    expect(bumpVersion("0.3.4", "major")).toBe("1.0.0");
  });

  it("defaults FAST_HOME to ~/.fast and honours the override", () => {
    expect(fastHome({ FAST_HOME: "/x/y" })).toBe("/x/y");
    expect(fastHome({}).endsWith(".fast")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The changelog
// ---------------------------------------------------------------------------
describe("releases: nextChangelog()", () => {
  const preamble = "# Changelog\n\nReleases before 0.2.2 were renumbered.\n\n";
  const older = "## v0.1.0 (2026-01-01)\n\n### Added\n\n- The first thing.\n";

  function section(changelog: string, version: string): string {
    const start = changelog.indexOf(`## v${version}`);
    const end = changelog.indexOf("\n## ", start + 1);
    return changelog.slice(start, end === -1 ? undefined : end + 1);
  }

  it("renames Unreleased to the version and keeps its curated entries", () => {
    const existing = `${preamble}## Unreleased\n\n### Fixed\n\n- A fix, in plain words.\n\n${older}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: a fix"]);
    expect(section(next, "0.1.1")).toStartWith(
      "## v0.1.1 (2026-02-02)\n\n### Fixed\n\n- A fix, in plain words.\n",
    );
    expect(next).toEndWith(older);
  });

  it("appends the commit subjects as a collapsed list under the release", () => {
    const existing = `${preamble}## Unreleased\n\n- Curated.\n\n${older}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one", "feat: two"]);
    expect(section(next, "0.1.1")).toBe(
      "## v0.1.1 (2026-02-02)\n\n- Curated.\n\n<details><summary>Commits</summary>\n\n- fix: one\n- feat: two\n\n</details>\n\n",
    );
  });

  it("starts a fresh empty Unreleased above the new release", () => {
    const existing = `${preamble}## Unreleased\n\n- Curated.\n\n${older}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(next).toStartWith(`${preamble}## Unreleased\n\n## v0.1.1 (2026-02-02)\n`);
    expect(next.match(/^## Unreleased$/gm)?.length).toBe(1);
  });

  it("keeps the preamble at the top once, never below the new entry", () => {
    const next = nextChangelog(`${preamble}${older}`, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(next.split("Releases before 0.2.2 were renumbered.").length).toBe(2);
    expect(next).toStartWith(preamble);
    expect(next.indexOf("## v0.1.1")).toBeLessThan(next.indexOf("## v0.1.0"));
  });

  it("lists only the commits when nothing was curated", () => {
    const next = nextChangelog(`${preamble}${older}`, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(section(next, "0.1.1")).toBe(
      "## v0.1.1 (2026-02-02)\n\n<details><summary>Commits</summary>\n\n- fix: one\n\n</details>\n\n",
    );
  });

  it("releases an empty Unreleased as the commit list alone", () => {
    const existing = `${preamble}## Unreleased\n\n${older}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(next).toBe(
      `${preamble}## Unreleased\n\n## v0.1.1 (2026-02-02)\n\n<details><summary>Commits</summary>\n\n- fix: one\n\n</details>\n\n${older}`,
    );
  });

  it("finds an Unreleased heading with trailing whitespace", () => {
    const existing = `${preamble}## Unreleased   \n\n- Curated.\n\n${older}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(section(next, "0.1.1")).toStartWith("## v0.1.1 (2026-02-02)\n\n- Curated.\n");
    expect(next.match(/^## Unreleased/gm)?.length).toBe(1);
  });

  it("reads a CRLF changelog and writes it back with LF", () => {
    const existing = `${preamble}## Unreleased\n\n- Curated.\n\n${older}`.replaceAll("\n", "\r\n");
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(next).not.toContain("\r");
    expect(section(next, "0.1.1")).toStartWith("## v0.1.1 (2026-02-02)\n\n- Curated.\n");
    expect(next.match(/^## Unreleased/gm)?.length).toBe(1);
  });

  it("takes an Unreleased that is not the first section, and opens the new one on top", () => {
    const newer = "## v0.1.0 (2026-01-01)\n\n- The first thing.\n\n";
    const oldest = "## v0.0.9 (2025-12-01)\n\n- Older.\n";
    const existing = `${preamble}${newer}## Unreleased\n\n- Curated.\n\n${oldest}`;
    const next = nextChangelog(existing, "0.1.1", "2026-02-02", ["fix: one"]);
    expect(next).toStartWith(`${preamble}## Unreleased\n\n## v0.1.1 (2026-02-02)\n\n- Curated.\n`);
    expect(next.match(/^## Unreleased/gm)?.length).toBe(1);
    expect(next).toEndWith(`</details>\n\n${newer}${oldest}`);
  });

  it("writes a header when there is no changelog yet", () => {
    const next = nextChangelog("", "0.1.0", "2026-02-02", ["feat: first"]);
    expect(next).toBe(
      "# Changelog\n\n## Unreleased\n\n## v0.1.0 (2026-02-02)\n\n<details><summary>Commits</summary>\n\n- feat: first\n\n</details>\n",
    );
  });
});

// ---------------------------------------------------------------------------
// The notice
// ---------------------------------------------------------------------------
describe("releases — update notice", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "fast-home-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  function writeLatest(content: string): void {
    mkdirSync(join(home, "releases"), { recursive: true });
    writeFileSync(join(home, "releases", "latest.json"), content);
  }

  it("names both versions and the command when a newer release exists", () => {
    writeLatest(JSON.stringify({ version: "0.2.0", tarballs: {} }));
    const notice = updateNotice("0.1.0", readLatestRelease(home));
    expect(notice).toContain("v0.2.0");
    expect(notice).toContain("v0.1.0");
    // bunx, because `fast` is not on PATH in an app and older apps have no script.
    expect(notice).toContain("bunx fast upgrade");
  });

  it("is only checked by dev, build and start", () => {
    for (const command of ["dev", "build", "start"])
      expect(shouldCheckForUpdate(command)).toBe(true);
    for (const command of ["db:migrate", "db:seed", "studio", "upgrade", "create", undefined]) {
      expect(shouldCheckForUpdate(command)).toBe(false);
    }
  });

  it("is silent with no latest.json", () => {
    expect(updateNotice("0.1.0", readLatestRelease(home))).toBeNull();
  });

  it("is silent when latest.json is not valid", () => {
    writeLatest("{ not json");
    expect(updateNotice("0.1.0", readLatestRelease(home))).toBeNull();
    writeLatest(JSON.stringify({ tarballs: {} }));
    expect(updateNotice("0.1.0", readLatestRelease(home))).toBeNull();
  });

  it("is silent when the release is the same or older", () => {
    writeLatest(JSON.stringify({ version: "0.1.0", tarballs: {} }));
    expect(updateNotice("0.1.0", readLatestRelease(home))).toBeNull();
    writeLatest(JSON.stringify({ version: "0.0.9", tarballs: {} }));
    expect(updateNotice("0.1.0", readLatestRelease(home))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// fast upgrade
// ---------------------------------------------------------------------------
describe("releases — upgradeManifest()", () => {
  const release = {
    version: "0.2.0",
    tarballs: {
      "@fast/core": "/r/0.2.0/fast-core-0.2.0.tgz",
      "@fast/cli": "/r/0.2.0/fast-cli-0.2.0.tgz",
    },
  };

  it("points every @fast dependency at the new release's tarball", () => {
    const result = upgradeManifest(
      {
        dependencies: { "@fast/core": "file:/r/0.1.0/fast-core-0.1.0.tgz", kleur: "^4" },
        devDependencies: { "@fast/cli": "file:/r/0.1.0/fast-cli-0.1.0.tgz" },
      },
      release,
    );
    expect(result.kind).toBe("upgraded");
    if (result.kind !== "upgraded") return;
    expect(result.manifest.dependencies?.["@fast/core"]).toBe("file:/r/0.2.0/fast-core-0.2.0.tgz");
    expect(result.manifest.devDependencies?.["@fast/cli"]).toBe("file:/r/0.2.0/fast-cli-0.2.0.tgz");
    expect(result.manifest.dependencies?.kleur).toBe("^4");
  });

  it("refuses an app on workspace deps, which already runs the checkout", () => {
    const result = upgradeManifest({ dependencies: { "@fast/core": "workspace:*" } }, release);
    expect(result.kind).toBe("workspace");
  });

  it("reports a @fast package the release does not carry", () => {
    const result = upgradeManifest(
      { dependencies: { "@fast/auth": "file:/r/0.1.0/fast-auth-0.1.0.tgz" } },
      release,
    );
    expect(result.kind).toBe("missing");
  });
});

// ---------------------------------------------------------------------------
// The release itself, against a throwaway repo
// ---------------------------------------------------------------------------
describe("releases — runRelease()", () => {
  let root: string;
  let repo: string;
  let home: string;

  async function git(...args: string[]): Promise<string> {
    const proc = Bun.spawn(["git", ...args], {
      cwd: repo,
      stdout: "pipe",
      stderr: "pipe",
      env: isolatedGitEnv(),
    });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return out.trim();
  }

  function writePackage(dir: string, name: string): void {
    mkdirSync(join(repo, "packages", dir, "src"), { recursive: true });
    writeFileSync(
      join(repo, "packages", dir, "package.json"),
      `${JSON.stringify({ name, version: "0.0.1", files: ["src"] }, null, 2)}\n`,
    );
    writeFileSync(join(repo, "packages", dir, "src", "index.ts"), "export {};\n");
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "fast-release-"));
    repo = join(root, "repo");
    home = join(root, "home");
    mkdirSync(repo);
    writePackage("core", "@fast/core");
    writePackage("create-fast", "create-fast");
    await git("init", "-q", "-b", "main");
    await git("config", "user.email", "t@example.com");
    await git("config", "user.name", "T");
    await git("add", ".");
    await git("commit", "-q", "-m", "feat: the first thing");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("refuses a dirty tree", async () => {
    writeFileSync(join(repo, "stray.txt"), "x");
    await expect(runRelease({ repoRoot: repo, kind: "minor", home })).rejects.toThrow(/clean/);
  });

  it("refuses a branch other than main", async () => {
    await git("switch", "-q", "-c", "feature");
    await expect(runRelease({ repoRoot: repo, kind: "minor", home })).rejects.toThrow(/main/);
  });

  it("puts the tree back when the release commit is rejected", async () => {
    // The real repo's pre-commit hook runs the whole gate; a failure there used
    // to leave every package.json bumped and CHANGELOG.md written.
    const hook = join(repo, ".git", "hooks", "pre-commit");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await expect(runRelease({ repoRoot: repo, kind: "minor", home })).rejects.toThrow();
    expect(await git("status", "--porcelain")).toBe("");
    expect(await git("tag", "-l")).toBe("");
    expect(existsSync(join(repo, "CHANGELOG.md"))).toBe(false);
    expect(existsSync(join(home, "releases"))).toBe(false);
  }, 60_000);

  it("ignores a GIT_INDEX_FILE inherited from an outer commit hook", async () => {
    // `git commit -a` runs the pre-commit hook, and so this suite, with
    // GIT_INDEX_FILE pointing at the outer repo's temporary index. A release that
    // honoured it would stage this throwaway repo's files into that commit.
    // A child process, because the variable has to be in the environment from
    // startup, as it is for a hook: Bun.spawn does not see later process.env edits.
    const outer = join(root, "outer-index");
    const script = `import { runRelease } from ${JSON.stringify(join(import.meta.dir, "..", "src", "releases.ts"))};
      await runRelease({ repoRoot: ${JSON.stringify(repo)}, kind: "minor", home: ${JSON.stringify(home)} });`;
    const child = Bun.spawn(["bun", "-e", script], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...isolatedGitEnv(), GIT_INDEX_FILE: outer },
    });
    expect(await child.exited).toBe(0);
    expect(existsSync(outer)).toBe(false);
    expect(await git("log", "-1", "--format=%s")).toBe("chore(release): v0.1.0");
  }, 60_000);

  it("releases the curated Unreleased section and keeps the preamble on top", async () => {
    writeFileSync(
      join(repo, "CHANGELOG.md"),
      "# Changelog\n\nA preamble line.\n\n## Unreleased\n\n### Added\n\n- A curated entry.\n",
    );
    await git("add", ".");
    await git("commit", "-q", "-m", "docs(changelog): curate");
    await runRelease({ repoRoot: repo, kind: "minor", home });

    const changelog = readFileSync(join(repo, "CHANGELOG.md"), "utf8");
    expect(changelog).toStartWith(
      "# Changelog\n\nA preamble line.\n\n## Unreleased\n\n## v0.1.0 (",
    );
    expect(changelog.split("A preamble line.").length).toBe(2);
    expect(changelog).toContain(
      "### Added\n\n- A curated entry.\n\n<details><summary>Commits</summary>\n\n- docs(changelog): curate\n",
    );
  }, 60_000);

  it("returns the changelog it would write on a dry run, and writes nothing", async () => {
    const plan = await runRelease({ repoRoot: repo, kind: "minor", home, dryRun: true });
    expect(plan.changelog).toContain("## v0.1.0 (");
    expect(plan.changelog).toContain("- feat: the first thing\n");
    expect(existsSync(join(repo, "CHANGELOG.md"))).toBe(false);
  });

  it("changes nothing on a dry run", async () => {
    const plan = await runRelease({ repoRoot: repo, kind: "minor", home, dryRun: true });
    expect(plan.version).toBe("0.1.0");
    expect(await git("status", "--porcelain")).toBe("");
    expect(await git("tag", "-l")).toBe("");
    expect(existsSync(join(home, "releases"))).toBe(false);
  });

  it("bumps every package, writes the changelog, commits, tags and packs", async () => {
    const result = await runRelease({ repoRoot: repo, kind: "minor", home });
    expect(result.version).toBe("0.1.0");

    for (const dir of ["core", "create-fast"]) {
      const pkg = JSON.parse(readFileSync(join(repo, "packages", dir, "package.json"), "utf8"));
      expect(pkg.version).toBe("0.1.0");
    }
    const changelog = readFileSync(join(repo, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("## v0.1.0");
    expect(changelog).toContain("feat: the first thing");

    expect(await git("tag", "-l")).toBe("v0.1.0");
    expect(await git("log", "-1", "--format=%s")).toBe("chore(release): v0.1.0");
    expect(await git("status", "--porcelain")).toBe("");

    const latest = readLatestRelease(home);
    expect(latest?.version).toBe("0.1.0");
    expect(existsSync(latest?.tarballs["@fast/core"] ?? "")).toBe(true);
    expect(existsSync(latest?.tarballs["create-fast"] ?? "")).toBe(true);
    expect(readRelease(home, "0.1.0")?.version).toBe("0.1.0");
  }, 60_000);

  it("lists only the commits since the previous release", async () => {
    await runRelease({ repoRoot: repo, kind: "minor", home });
    writeFileSync(join(repo, "packages", "core", "src", "index.ts"), "export const x = 1;\n");
    await git("commit", "-q", "-am", "fix: the second thing");
    await runRelease({ repoRoot: repo, kind: "patch", home });

    const changelog = readFileSync(join(repo, "CHANGELOG.md"), "utf8");
    const newest = changelog.slice(0, changelog.indexOf("## v0.1.0"));
    expect(newest).toContain("## v0.1.1");
    expect(newest).toContain("fix: the second thing");
    expect(newest).not.toContain("feat: the first thing");
    expect(newest).not.toContain("chore(release)");
    expect(readLatestRelease(home)?.version).toBe("0.1.1");
  }, 60_000);

  it("runs beforePack after the release commit and before packing", async () => {
    let tagged = "";
    await runRelease({
      repoRoot: repo,
      kind: "minor",
      home,
      beforePack: async () => {
        tagged = await git("tag", "-l");
        mkdirSync(join(repo, "packages", "create-fast", "src", "extra"), { recursive: true });
        writeFileSync(join(repo, "packages", "create-fast", "src", "extra", "a.txt"), "a");
      },
    });
    expect(tagged).toBe("v0.1.0");
    const tarball = join(home, "releases", "0.1.0", "create-fast-0.1.0.tgz");
    const list = Bun.spawnSync(["tar", "-tzf", tarball]).stdout.toString();
    expect(list).toContain("package/src/extra/a.txt");
  }, 60_000);

  // v0.2.0 shipped a create-fast that called its own current templates stale,
  // because the sync could only be committed after the release that needed it.
  describe("carrying the template sync forward", () => {
    const synced = (): string =>
      join(repo, "packages", "create-fast", "templates", ".synced-version");

    async function syncAt(version: string): Promise<void> {
      mkdirSync(dirname(synced()), { recursive: true });
      writeFileSync(synced(), `${version}\n`);
      await git("add", ".");
      await git("commit", "-q", "-m", `feat(create-fast): sync templates with v${version}`);
    }

    async function change(file: string, subject: string): Promise<void> {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), `${subject}\n`);
      await git("add", ".");
      await git("commit", "-q", "-m", subject);
    }

    it("bumps .synced-version when only create-fast changed since the sync", async () => {
      await syncAt("0.0.1");
      await change("packages/create-fast/index.ts", "fix(create-fast): a scaffolder fix");
      const plan = await runRelease({ repoRoot: repo, kind: "patch", home });
      expect(plan.templatesCarried).toBe(true);
      expect(readFileSync(synced(), "utf8").trim()).toBe("0.0.2");
      expect(await git("status", "--porcelain")).toBe("");
    }, 60_000);

    it("still bumps it when only tests or the release tooling changed", async () => {
      await syncAt("0.0.1");
      await change("packages/core/tests/x.test.ts", "test(core): a test");
      await change("packages/cli/src/releases.ts", "fix(cli): the release itself");
      const plan = await runRelease({ repoRoot: repo, kind: "patch", home });
      expect(plan.templatesCarried).toBe(true);
    }, 60_000);

    it("leaves it when core, compiler, cli or docs changed since the sync", async () => {
      await syncAt("0.0.1");
      await change("packages/core/src/index.ts", "feat(core): a new idiom");
      const plan = await runRelease({ repoRoot: repo, kind: "patch", home });
      expect(plan.templatesCarried).toBe(false);
      expect(readFileSync(synced(), "utf8").trim()).toBe("0.0.1");
    }, 60_000);

    it("leaves it when the templates were synced for an older version", async () => {
      await syncAt("0.0.0");
      const plan = await runRelease({ repoRoot: repo, kind: "patch", home });
      expect(plan.templatesCarried).toBe(false);
      expect(readFileSync(synced(), "utf8").trim()).toBe("0.0.0");
    }, 60_000);

    it("reports the carry on a dry run without writing it", async () => {
      await syncAt("0.0.1");
      const plan = await runRelease({ repoRoot: repo, kind: "patch", home, dryRun: true });
      expect(plan.templatesCarried).toBe(true);
      expect(readFileSync(synced(), "utf8").trim()).toBe("0.0.1");
    });
  });
});

// ---------------------------------------------------------------------------
// The CLI surface
// ---------------------------------------------------------------------------
describe("fast CLI — version, notice and upgrade", () => {
  const CLI = join(import.meta.dir, "..", "src", "index.ts");
  const version = (
    JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  let root: string;
  let home: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-cli-rel-"));
    home = join(root, "home");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function fast(args: string[], cwd: string): Promise<{ code: number; output: string }> {
    const proc = Bun.spawn(["bun", CLI, ...args], {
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

  function publish(v: string): void {
    mkdirSync(join(home, "releases"), { recursive: true });
    writeFileSync(
      join(home, "releases", "latest.json"),
      JSON.stringify({ version: v, tarballs: {} }),
    );
  }

  it("prints its version", async () => {
    const result = await fast(["--version"], root);
    expect(result.code).toBe(0);
    expect(result.output.trim()).toBe(version);
  });

  it("warns on build when a newer release exists, and not on db commands", async () => {
    publish("99.0.0");
    expect((await fast(["build"], root)).output).toContain("Fast v99.0.0 is available");
    expect((await fast(["db:seed"], root)).output).not.toContain("is available");
  }, 30_000);

  it("upgrade leaves a workspace app alone", async () => {
    publish("99.0.0");
    const manifest = JSON.stringify({ dependencies: { "@fast/core": "workspace:*" } });
    writeFileSync(join(root, "package.json"), manifest);
    const result = await fast(["upgrade"], root);
    expect(result.code).toBe(0);
    expect(result.output).toContain("workspace");
    expect(readFileSync(join(root, "package.json"), "utf8")).toBe(manifest);
  });

  it("upgrade explains how to make a release when there is none", async () => {
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    const result = await fast(["upgrade"], root);
    expect(result.code).toBe(1);
    expect(result.output).toContain("bun run release");
  });
});
