import { describe, expect, it } from "bun:test";

import { defineConfig } from "../../core/src/config";
import { validateFastConfig } from "../src/config";
import { readIconConfig } from "../src/icon-config";

// PRD-131 Task 3: the icons block of fast.config.ts, typed through FastConfig and
// checked by the one validator.

describe("readIconConfig(): the icons block", () => {
  it("no block: default size, no class, every installed set typed", () => {
    expect(readIconConfig(undefined)).toEqual({ compile: {}, sets: undefined });
    expect(readIconConfig({})).toEqual({ compile: {}, sets: undefined });
  });

  it("reads sets, scale and defaultClass", () => {
    const config = defineConfig({
      icons: { sets: ["lucide", "mdi"], scale: 1.25, defaultClass: "icon" },
    });
    expect(readIconConfig(config)).toEqual({
      compile: { scale: 1.25, defaultClass: "icon" },
      sets: ["lucide", "mdi"],
    });
  });
});

describe("validateFastConfig(): icons", () => {
  it("accepts a valid block", () => {
    expect(() =>
      validateFastConfig({ icons: { sets: ["lucide"], scale: 2, defaultClass: "i" } }, "/app"),
    ).not.toThrow();
  });

  it("refuses an unknown icons key, suggesting the known one", () => {
    expect(() => validateFastConfig({ icons: { set: ["lucide"] } }, "/app")).toThrow(
      'fast.config.ts: unknown key "icons.set". Did you mean "icons.sets"?',
    );
  });

  it("refuses sets that is not an array of set names", () => {
    expect(() => validateFastConfig({ icons: { sets: "lucide" } }, "/app")).toThrow(
      'fast.config.ts: icons.sets must be an array, not "lucide".',
    );
    expect(() => validateFastConfig({ icons: { sets: ["Lucide Icons"] } }, "/app")).toThrow(
      'fast.config.ts: icons.sets holds Iconify set names such as "lucide", not "Lucide Icons".',
    );
  });

  it("refuses a scale that is not a positive number", () => {
    expect(() => validateFastConfig({ icons: { scale: "2" } }, "/app")).toThrow(
      'fast.config.ts: icons.scale must be a number, not "2".',
    );
    expect(() => validateFastConfig({ icons: { scale: 0 } }, "/app")).toThrow(
      "fast.config.ts: icons.scale must be a number above 0, not 0.",
    );
  });

  it("refuses a defaultClass that is not a string", () => {
    expect(() => validateFastConfig({ icons: { defaultClass: true } }, "/app")).toThrow(
      "fast.config.ts: icons.defaultClass must be a string, not true.",
    );
  });
});
