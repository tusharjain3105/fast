// PRD-144: the server's validator and the generated head script keep and refuse the same
// stored values. One table, run against both; the script runs in a bare vm sandbox.

import { describe, expect, it } from "bun:test";
import { runInNewContext } from "node:vm";

import { preferenceScript } from "../../src/preferences/head";
import { readPreferenceSpecs, validPreference } from "../../src/preferences/spec";
import { parseCookieHeader } from "../../src/server/cookie";

const SPECS = readPreferenceSpecs({
  theme: {
    values: ["light", "dark"],
    default: "system",
    system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
  },
  big: { type: "number", min: -1e20, max: 1e20, default: 0, target: { cssVar: "--big" } },
  scale: { type: "number", min: 0.8, max: 1.6, step: 0.05, default: 1, target: { cssVar: "--s" } },
  accent: { type: "string", pattern: /#[0-9a-f]{6}/i, default: "#336699" },
  font: { type: "string", pattern: /.*/, default: "serif", target: { cssVar: "--font" } },
});

type Api = { c: Record<string, unknown>; s(name: string, value: unknown): boolean };

// The script with nothing but the globals it reads.
function sandboxedScript(cookie = ""): Api {
  const html = {
    setAttribute(): void {},
    style: { setProperty(): void {} },
    classList: { add(): void {}, remove(): void {} },
  };
  const window: { __fastPrefs?: Api } = {};
  runInNewContext(preferenceScript(SPECS), {
    window,
    document: { cookie, documentElement: html },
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
  ["font", "Georgia, serif"],
  ["font", "a;color:red"],
  ["font", "a/*x"],
  ["font", "x*/b"],
  ["font", "a{"],
  ["font", "a}"],
  ["font", "a\\9"],
  ["font", '"Georgia, serif'],
  ["font", "Georgia'"],
  ["font", "url(x)"],
  ["font", "a)"],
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

describe("the head script: names that are not preferences", () => {
  it("__proto__, constructor and hasOwnProperty are refused without throwing", () => {
    const script = sandboxedScript();
    for (const name of ["__proto__", "constructor", "hasOwnProperty", "toString", "nope"]) {
      expect([name, script.s(name, "dark")]).toEqual([name, false]);
    }
  });
});

describe("a CSS variable's value: nothing that ends the declaration or opens a comment", () => {
  it("both refuse /*, */, ;, {, }, a backslash, quotes and parentheses", () => {
    const script = sandboxedScript();
    const font = SPECS.find((spec) => spec.name === "font");
    if (font === undefined) throw new Error("font");
    const refused = ["a;color:red", "a/*x", "x*/b", "a{", "a}", "a\\9"];
    // An unbalanced quote or parenthesis would swallow the rest of a style attribute.
    refused.push('"Georgia, serif', "Georgia'", "url(x)", "a)");
    for (const stored of refused) {
      expect([stored, validPreference(font, stored), script.s("font", stored)]).toEqual([
        stored,
        undefined,
        false,
      ]);
    }
    expect(validPreference(font, "Georgia, serif")).toBe("Georgia, serif");
  });
});

describe("a pattern's m flag: still a whole-value match", () => {
  it("both refuse a value that matches on one line only", () => {
    const specs = readPreferenceSpecs({
      code: { type: "string", pattern: /ok/m, default: "ok" },
    });
    const html = {
      setAttribute(): void {},
      style: { setProperty(): void {} },
      classList: { add(): void {}, remove(): void {} },
    };
    const window: { __fastPrefs?: Api } = {};
    runInNewContext(preferenceScript(specs), {
      window,
      document: { cookie: "", documentElement: html },
      matchMedia: () => ({ matches: false, addEventListener(): void {} }),
    });
    const spec = specs[0];
    if (spec === undefined || window.__fastPrefs === undefined) throw new Error("setup");
    for (const stored of ["ok\nx", "x\nok", "ok\n"]) {
      expect([stored, validPreference(spec, stored), window.__fastPrefs.s("code", stored)]).toEqual(
        [stored, undefined, false],
      );
    }
    expect(validPreference(spec, "ok")).toBe("ok");
  });
});

describe("a cookie sent twice: the server and the script keep the same one", () => {
  it("both keep the first, as a browser sends the most specific path first", () => {
    const header = "fast-pref-theme=dark; fast-pref-theme=light";
    expect(sandboxedScript(header).c.theme).toBe("dark");
    expect(parseCookieHeader(header)["fast-pref-theme"]).toBe("dark");
  });
});
