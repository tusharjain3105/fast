import { describe, expect, it } from "bun:test";

import type { Advisory, AdvisorySeverity } from "../../src/advisories/feed";
import { selectPatch } from "../../src/advisories/select";
import { feedOf } from "./test-keys";

const SHA = `sha512-${"A".repeat(86)}==`;

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: "FAST-1",
    severity: "critical",
    package: "@fast/core",
    affected: ">=0.2.0 <0.2.4",
    fixed: "0.2.4",
    patch: { name: "@fast/core", version: "0.2.4", sha512: SHA },
    ...overrides,
  };
}

function select(
  advisories: Advisory[],
  options: { installed?: string; running?: string; code?: AdvisorySeverity[]; bad?: string[] } = {},
): string | null {
  const installed = options.installed ?? "0.2.3";
  return (
    selectPatch({
      feed: feedOf({ advisories }),
      installed: { "@fast/core": installed, "@fast/cli": installed, "@fast/compiler": installed },
      running: options.running === undefined ? undefined : { "@fast/core": options.running },
      codeSeverities: new Set(options.code ?? ["critical"]),
      bad: new Set(options.bad ?? []),
    })?.patch.version ?? null
  );
}

// ---------------------------------------------------------------------------
// Task 3: which patch a server swaps to
// ---------------------------------------------------------------------------

describe("selectPatch(): what may swap", () => {
  it("an advisory affecting the installed version, with a patch, at an enabled severity", () => {
    expect(select([advisory()])).toBe("0.2.4");
  });

  it("not when the severity does not swap code", () => {
    expect(select([advisory({ severity: "high" })])).toBeNull();
    expect(select([advisory()], { code: [] })).toBeNull();
  });

  it("not outside the affected range, without a patch, or marked rebuild", () => {
    expect(select([advisory()], { installed: "0.2.4" })).toBeNull();
    expect(select([advisory({ patch: undefined })])).toBeNull();
    expect(select([advisory({ rebuild: true })])).toBeNull();
  });

  it("downgrade refused: never to a version at or below the installed one", () => {
    const old = advisory({
      affected: "<0.3.0",
      patch: { name: "@fast/core", version: "0.2.2", sha512: SHA },
    });
    expect(select([old])).toBeNull();
    const same = advisory({
      affected: "<0.3.0",
      patch: { name: "@fast/core", version: "0.2.3", sha512: SHA },
    });
    expect(select([same])).toBeNull();
  });

  it("only within the installed major.minor", () => {
    const minor = advisory({
      affected: "<0.3.1",
      fixed: "0.3.1",
      patch: { name: "@fast/core", version: "0.3.1", sha512: SHA },
    });
    expect(select([minor])).toBeNull();
    const major = advisory({
      affected: "<1.0.1",
      fixed: "1.0.1",
      patch: { name: "@fast/core", version: "1.0.1", sha512: SHA },
    });
    expect(select([major])).toBeNull();
  });

  it("not below the advisory's fixed version", () => {
    const early = advisory({ fixed: "0.2.5" });
    expect(select([early])).toBeNull();
  });

  it("not a package fast start does not run", () => {
    expect(
      select([advisory({ patch: { name: "@fast/auth", version: "0.2.4", sha512: SHA } })]),
    ).toBeNull();
  });

  it("not at or below what is running, nor a version marked bad", () => {
    expect(select([advisory()], { running: "0.2.4" })).toBeNull();
    expect(select([advisory()], { bad: ["@fast/core@0.2.4"] })).toBeNull();
  });

  it("the newest of several", () => {
    const later = advisory({
      id: "FAST-2",
      affected: "<0.2.6",
      fixed: "0.2.6",
      patch: { name: "@fast/core", version: "0.2.6", sha512: SHA },
    });
    expect(select([advisory(), later])).toBe("0.2.6");
    expect(select([advisory(), later], { running: "0.2.4" })).toBe("0.2.6");
  });
});
