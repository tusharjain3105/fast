import { describe, expect, it } from "bun:test";

import { forwardedExecArgv, RERUN_ENV, rerunInApp } from "../src/run-in-app";

const APP = "/work/repo/apps/site";

function plan(args: string[], cwd: string, env: Record<string, string | undefined> = {}) {
  const positionals = args.filter((a) => !a.startsWith("-"));
  return rerunInApp({ args, positionals, cwd, env });
}

// ---------------------------------------------------------------------------
// dev, build and start always run from the app's own directory
// ---------------------------------------------------------------------------
describe("rerunInApp(): when the CLI re-runs itself in the app", () => {
  it("re-runs from the app, with the path made absolute, when started elsewhere", () => {
    expect(plan(["build", "apps/site", "--no-audit"], "/work/repo")).toEqual({
      cwd: APP,
      args: ["build", APP, "--no-audit"],
    });
    expect(plan(["dev", "../site", "--port", "3100"], "/work/repo/apps/other")).toEqual({
      cwd: APP,
      args: ["dev", APP, "--port", "3100"],
    });
  });

  it("does nothing when already in the app, or when no path was given", () => {
    expect(plan(["build", "."], APP)).toBeNull();
    expect(plan(["build", APP], APP)).toBeNull();
    expect(plan(["dev"], "/anywhere")).toBeNull();
  });

  it("only applies to dev, build and start", () => {
    expect(plan(["create", "my-app"], "/work")).toBeNull();
    expect(plan(["upgrade", "apps/site"], "/work/repo")).toBeNull();
  });

  it("never re-runs twice", () => {
    expect(plan(["build", "apps/site"], "/work/repo", { [RERUN_ENV]: "1" })).toBeNull();
  });

  it("leaves a flag's value alone when it happens to equal the path", () => {
    expect(plan(["start", "--port", "3100", "3100"], "/work")?.args).toEqual([
      "start",
      "--port",
      "3100",
      "/work/3100",
    ]);
  });
});

describe("forwardedExecArgv(): Bun's flags for the child (PRD-159)", () => {
  it("keeps every flag, with --preload paths made absolute", () => {
    expect(
      forwardedExecArgv(
        ["--preload", "./keys.ts", "--smol", "--preload=x/y.ts", "-r", "z.ts"],
        "/repo",
      ),
    ).toEqual([
      "--preload",
      "/repo/keys.ts",
      "--smol",
      "--preload=/repo/x/y.ts",
      "-r",
      "/repo/z.ts",
    ]);
    expect(forwardedExecArgv([], "/repo")).toEqual([]);
  });
});
