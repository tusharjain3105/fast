import { describe, expect, it } from "bun:test";

import { pinFastDeps } from "../manifest";
import type { Release } from "../releases";

const RELEASE: Release = {
  version: "2.0.0",
  tarballs: {
    "@fast/core": "/r/fast-core-2.0.0.tgz",
    "@fast/cli": "/r/fast-cli-2.0.0.tgz",
    "@fast/compiler": "/r/fast-compiler-2.0.0.tgz",
    "@fast/session": "/r/fast-session-2.0.0.tgz",
    "@fast/cache": "/r/fast-cache-2.0.0.tgz",
    "create-fast": "/r/create-fast-2.0.0.tgz",
  },
};

describe("pinFastDeps() - in the repo", () => {
  it("pins every @fast dep and the base three to workspace:*", () => {
    const out = pinFastDeps(
      { dependencies: { "@fast/session": "workspace:*", fast: "latest", zod: "^3" } },
      null,
    );
    expect(out.dependencies).toEqual({
      "@fast/session": "workspace:*",
      zod: "^3",
      "@fast/core": "workspace:*",
      "@fast/compiler": "workspace:*",
      "@fast/cli": "workspace:*",
    });
    expect(out.overrides).toBeUndefined();
  });

  it("drops @fast packages from devDependencies, keeping the rest", () => {
    const out = pinFastDeps(
      { devDependencies: { "@fast/cli": "latest", typescript: "latest" } },
      null,
    );
    expect(out.devDependencies).toEqual({ typescript: "latest" });
  });
});

describe("pinFastDeps() - outside the repo", () => {
  it("points each declared @fast dep at its tarball", () => {
    const out = pinFastDeps({ dependencies: { "@fast/session": "workspace:*" } }, RELEASE);
    expect(out.dependencies?.["@fast/session"]).toBe("file:/r/fast-session-2.0.0.tgz");
    expect(out.dependencies?.["@fast/core"]).toBe("file:/r/fast-core-2.0.0.tgz");
  });

  it("overrides every @fast package in the release, so transitive deps resolve locally", () => {
    const out = pinFastDeps({ overrides: { lodash: "4.17.21" } }, RELEASE);
    expect(out.overrides).toEqual({
      lodash: "4.17.21",
      "@fast/core": "file:/r/fast-core-2.0.0.tgz",
      "@fast/cli": "file:/r/fast-cli-2.0.0.tgz",
      "@fast/compiler": "file:/r/fast-compiler-2.0.0.tgz",
      "@fast/session": "file:/r/fast-session-2.0.0.tgz",
      "@fast/cache": "file:/r/fast-cache-2.0.0.tgz",
    });
  });

  it("refuses a @fast dep the release does not carry", () => {
    expect(() => pinFastDeps({ dependencies: { "@fast/auth": "workspace:*" } }, RELEASE)).toThrow(
      /v2\.0\.0 has no @fast\/auth/,
    );
  });

  it("leaves its input untouched", () => {
    const input = { dependencies: { "@fast/core": "workspace:*" } };
    pinFastDeps(input, RELEASE);
    expect(input.dependencies["@fast/core"]).toBe("workspace:*");
  });
});
