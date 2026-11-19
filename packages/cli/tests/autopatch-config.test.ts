// PRD-159: security.autoPatch, typed and validated.
import { describe, expect, it } from "bun:test";

import { isInvalidConfig, validateFastConfig } from "../src/config";
import { autoPatchEnabled, readAutoPatch } from "../src/security-config";

function errorOf(config: unknown): string {
  try {
    validateFastConfig(config, "/app");
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

describe("security.autoPatch: validation", () => {
  it("accepts a boolean or an object of known keys", () => {
    for (const autoPatch of [true, false, {}, { critical: false, high: true, code: true }]) {
      expect(errorOf({ security: { autoPatch } })).toBe("");
    }
  });

  it("an unknown key is a config error", () => {
    expect(errorOf({ security: { autoPatch: { urgent: true } } })).toContain(
      'unknown key "security.autoPatch.urgent"',
    );
    expect(errorOf({ security: { autoPatch: { hihg: true } } })).toContain(
      'Did you mean "security.autoPatch.high"?',
    );
  });

  it("a wrong type is a config error", () => {
    expect(errorOf({ security: { autoPatch: "on" } })).toContain(
      "security.autoPatch must be true, false or an object",
    );
    expect(errorOf({ security: { autoPatch: { code: "yes" } } })).toContain(
      "security.autoPatch.code must be true or false",
    );
  });
});

describe("readAutoPatch(): the defaults", () => {
  it("unset: critical shields only", () => {
    expect(readAutoPatch(undefined)).toEqual({
      critical: true,
      high: false,
      medium: false,
      low: false,
      code: false,
    });
    expect(readAutoPatch({})).toEqual(readAutoPatch(undefined));
  });

  it("false: nothing; true: every severity, with code", () => {
    expect(autoPatchEnabled(readAutoPatch({ autoPatch: false }))).toBe(false);
    expect(readAutoPatch({ autoPatch: true })).toEqual({
      critical: true,
      high: true,
      medium: true,
      low: true,
      code: true,
    });
  });

  it("an object keeps critical on unless it says otherwise", () => {
    expect(readAutoPatch({ autoPatch: { high: true, code: true } })).toEqual({
      critical: true,
      high: true,
      medium: false,
      low: false,
      code: true,
    });
    const none = readAutoPatch({ autoPatch: { critical: false } });
    expect(autoPatchEnabled(none)).toBe(false);
  });
});
