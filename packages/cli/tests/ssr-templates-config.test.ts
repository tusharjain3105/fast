import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readBuiltSsrTemplates,
  resolveSsrTemplates,
  resolveStartSsrTemplates,
  writeBuiltSsrTemplates,
} from "../src/ssr-templates-config";

// ---------------------------------------------------------------------------
// Task 4: the SSR templates switch, from fast.config.ts and the environment
// ---------------------------------------------------------------------------

describe("resolveSsrTemplates() - config and environment", () => {
  it("is on by default", () => {
    expect(resolveSsrTemplates(undefined, {})).toBe(true);
    expect(resolveSsrTemplates({}, {})).toBe(true);
    expect(resolveSsrTemplates({ ssr: {} }, {})).toBe(true);
  });

  it("is off when fast.config.ts sets ssr.templates to false", () => {
    expect(resolveSsrTemplates({ ssr: { templates: false } }, {})).toBe(false);
    expect(resolveSsrTemplates({ ssr: { templates: true } }, {})).toBe(true);
  });

  it("lets FAST_SSR_TEMPLATES override the config either way", () => {
    expect(resolveSsrTemplates({}, { FAST_SSR_TEMPLATES: "0" })).toBe(false);
    expect(resolveSsrTemplates({}, { FAST_SSR_TEMPLATES: "false" })).toBe(false);
    expect(resolveSsrTemplates({ ssr: { templates: false } }, { FAST_SSR_TEMPLATES: "1" })).toBe(
      true,
    );
    expect(resolveSsrTemplates({ ssr: { templates: false } }, { FAST_SSR_TEMPLATES: "true" })).toBe(
      true,
    );
    expect(resolveSsrTemplates({ ssr: { templates: false } }, { FAST_SSR_TEMPLATES: "" })).toBe(
      false,
    );
  });

  it("warns about an unrecognised FAST_SSR_TEMPLATES value, and ignores it", () => {
    const warnings: string[] = [];
    const warn = (message: string): void => {
      warnings.push(message);
    };
    expect(resolveSsrTemplates({}, { FAST_SSR_TEMPLATES: "off" }, warn)).toBe(true);
    expect(resolveSsrTemplates({}, { FAST_SSR_TEMPLATES: "0" }, warn)).toBe(false);
    expect(resolveSsrTemplates({}, {}, warn)).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('FAST_SSR_TEMPLATES="off"');
  });

  it("rejects a value that is not a boolean", () => {
    expect(() => resolveSsrTemplates({ ssr: { templates: "no" } }, {})).toThrow("ssr.templates");
  });
});

describe("writeBuiltSsrTemplates() - decided at fast build time", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-ssr-flag-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("records the build's choice for fast start to read", async () => {
    expect(readBuiltSsrTemplates(dir)).toBeUndefined();
    await writeBuiltSsrTemplates(dir, false);
    expect(readBuiltSsrTemplates(dir)).toBe(false);
    await writeBuiltSsrTemplates(dir, true);
    expect(readBuiltSsrTemplates(dir)).toBe(true);
  });

  it("serves what was built, whatever the config says now", async () => {
    await writeBuiltSsrTemplates(dir, false);
    expect(resolveStartSsrTemplates(dir, { ssr: { templates: true } }, {})).toBe(false);
    await writeBuiltSsrTemplates(dir, true);
    expect(resolveStartSsrTemplates(dir, { ssr: { templates: false } }, {})).toBe(true);
  });

  it("still lets the environment override at start", async () => {
    await writeBuiltSsrTemplates(dir, true);
    expect(resolveStartSsrTemplates(dir, {}, { FAST_SSR_TEMPLATES: "false" })).toBe(false);
  });

  it("warns when the environment overrides what the build recorded", async () => {
    const warnings: string[] = [];
    const warn = (message: string): void => {
      warnings.push(message);
    };
    await writeBuiltSsrTemplates(dir, true);
    expect(resolveStartSsrTemplates(dir, {}, { FAST_SSR_TEMPLATES: "1" }, warn)).toBe(true);
    expect(warnings).toEqual([]);
    expect(resolveStartSsrTemplates(dir, {}, { FAST_SSR_TEMPLATES: "0" }, warn)).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("the build recorded templates on");
  });

  it("falls back to the config for a build that recorded nothing", () => {
    expect(resolveStartSsrTemplates(dir, { ssr: { templates: false } }, {})).toBe(false);
    expect(resolveStartSsrTemplates(dir, undefined, {})).toBe(true);
  });
});
