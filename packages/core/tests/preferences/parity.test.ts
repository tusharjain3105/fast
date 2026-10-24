// PRD-144: the server's validator and the generated head script keep and refuse the same
// stored values. One table, run against both; the script runs in a bare vm sandbox.

import { describe, expect, it } from "bun:test";
import { runInNewContext } from "node:vm";

import { preferenceScript } from "../../src/preferences/head";
import { readPreferenceSpecs, validPreference } from "../../src/preferences/spec";

const SPECS = readPreferenceSpecs({
  theme: {
    values: ["light", "dark"],
    default: "system",
    system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
  },
  big: { type: "number", min: -1e20, max: 1e20, default: 0, target: { cssVar: "--big" } },
  scale: { type: "number", min: 0.8, max: 1.6, step: 0.05, default: 1, target: { cssVar: "--s" } },
  accent: { type: "string", pattern: /#[0-9a-f]{6}/i, default: "#336699" },
});

type Api = { s(name: string, value: unknown): boolean };

// The script with nothing but the globals it reads.
function sandboxedScript(): Api {
  const html = {
    setAttribute(): void {},
    style: { setProperty(): void {} },
    classList: { add(): void {}, remove(): void {} },
  };
  const window: { __fastPrefs?: Api } = {};
  runInNewContext(preferenceScript(SPECS), {
    window,
    document: { cookie: "", documentElement: html },
    matchMedia: () => ({ matches: false, addEventListener(): void {} }),
  });
  if (window.__fastPrefs === undefined) throw new Error("the script set no API");
  return window.__fastPrefs;
}

const TABLE: [name: string, stored: string][] = [
  ["theme", "dark"],
  ["theme", "system"],
  ["theme", "Dark"],
  ["theme", "constructor"],
  ["theme", "__proto__"],
  ["big", "123456789012345"],
  ["big", "1234567890123456"],
  ["big", "-123456789012345"],
  ["big", "1.123456789012345"],
  ["big", "1.1234567890123456"],
  ["big", "1e5"],
  ["big", "0x10"],
  ["big", " 1"],
  ["big", "1."],
  ["big", ".5"],
  ["big", "-0"],
  ["big", "Infinity"],
  ["scale", "1.05"],
  ["scale", "1.06"],
  ["scale", "1.6"],
  ["scale", "1.65"],
  ["scale", "0.8"],
  ["accent", "#abcdef"],
  ["accent", "#ABCDEF"],
  ["accent", "abcdef"],
  ["accent", "#abcdefa"],
  ["accent", `#${"a".repeat(300)}`],
];

// ---------------------------------------------------------------------------
// Task 1: one rule for the server and the script
// ---------------------------------------------------------------------------

describe("validPreference() and the head script: the same rules", () => {
  it("keep and refuse every stored value in the table alike", () => {
    const script = sandboxedScript();
    const rows = TABLE.map(([name, stored]) => {
      const spec = SPECS.find((candidate) => candidate.name === name);
      if (spec === undefined) throw new Error(name);
      return [name, stored, validPreference(spec, stored) !== undefined, script.s(name, stored)];
    });
    expect(rows.filter(([, , server, browser]) => server !== browser)).toEqual([]);
  });
});
