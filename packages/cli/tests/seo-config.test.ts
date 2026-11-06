import { describe, expect, it } from "bun:test";

import { isInvalidConfig, resolvedConfigRows, validateFastConfig } from "../src/config";
import { readSeoConfig, seoConfigStatements, seoPlaceholderWarnings } from "../src/seo-config";

// PRD-127 task 1: the seo block of fast.config.ts.

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, process.cwd());
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Task 1: config validation
// ---------------------------------------------------------------------------

describe("validateFastConfig(): the seo block", () => {
  it("accepts every seo key at a valid value", () => {
    const config = {
      server: { origin: "https://example.com" },
      seo: { description: "About", image: "/og.png", sitemap: false, robots: true },
    };
    expect(validateFastConfig(config, process.cwd())).toBe(config);
    expect(messageOf({ seo: { image: "https://cdn.example.com/og.png" } })).toBe("");
    expect(messageOf({ seo: {} })).toBe("");
  });

  it("names the key and the type for a wrong value", () => {
    expect(messageOf({ seo: true })).toBe("fast.config.ts: seo must be an object, not true.");
    expect(messageOf({ seo: { description: 1 } })).toBe(
      "fast.config.ts: seo.description must be a string, not 1.",
    );
    expect(messageOf({ seo: { sitemap: "yes" } })).toBe(
      'fast.config.ts: seo.sitemap must be true or false, not "yes".',
    );
    expect(messageOf({ seo: { robots: 0 } })).toBe(
      "fast.config.ts: seo.robots must be true or false, not 0.",
    );
  });

  it("refuses an unknown seo key with a suggestion", () => {
    expect(messageOf({ seo: { descripton: "x" } })).toBe(
      'fast.config.ts: unknown key "seo.descripton". Did you mean "seo.description"?',
    );
  });

  it("refuses an image that is neither a path nor an http or https URL", () => {
    for (const bad of ["javascript:alert(1)", "data:image/png;base64,AA", "og.png", 5]) {
      expect(messageOf({ seo: { image: bad } })).toContain("fast.config.ts seo.image must be");
    }
  });

  it("fast config shows the seo keys", () => {
    const rows = resolvedConfigRows({ seo: { description: "About" } });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    expect(byKey.get("seo.description")).toEqual({
      key: "seo.description",
      value: "About",
      source: "file",
    });
    expect(byKey.get("seo.sitemap")?.source).toBe("default");
  });
});

describe("readSeoConfig(): the block as the server uses it", () => {
  it("is null with no seo block", () => {
    expect(readSeoConfig(undefined)).toBeNull();
    expect(readSeoConfig({ title: "x", server: { origin: "https://example.com" } })).toBeNull();
  });

  it("reads the values, the origin, and both files on by default", () => {
    expect(
      readSeoConfig({
        server: { origin: "https://example.com/" },
        seo: { description: "About", image: "/og.png" },
      }),
    ).toEqual({
      config: { description: "About", image: "/og.png", origin: "https://example.com" },
      sitemap: true,
      robots: true,
    });
  });

  it("turns each file off, and has no origin when server.origin is unset", () => {
    expect(readSeoConfig({ seo: { sitemap: false, robots: false } })).toEqual({
      config: {},
      sitemap: false,
      robots: false,
    });
  });
});

describe("seoConfigStatements(): the client entry lines", () => {
  it("none with no seo block", () => {
    expect(seoConfigStatements(null)).toEqual([]);
  });

  it("hands the config to the client, with < escaped for an inline script", () => {
    const lines = seoConfigStatements({
      config: { description: "</script><script>alert(1)</script>" },
      sitemap: true,
      robots: true,
    });
    expect(lines[0]).toBe('import { setSeoConfig } from "@fast/core/client";');
    expect(lines[1]).not.toContain("</script>");
    expect(lines[1]).toContain("\\u003c/script>");
  });
});

// ---------------------------------------------------------------------------
// Task 4: placeholders left from create-fast
// ---------------------------------------------------------------------------

describe("seoPlaceholderWarnings(): what create-fast's placeholders still say", () => {
  it("names each key and the file", () => {
    expect(
      seoPlaceholderWarnings({
        server: { origin: "https://example.com" },
        seo: { description: "TODO: one sentence about My App" },
      }),
    ).toEqual([
      'fast.config.ts server.origin is still the placeholder "https://example.com": set it to your site\'s public URL.',
      'fast.config.ts seo.description still starts with "TODO": write one sentence about the app.',
    ]);
  });

  it("none once both are filled in, and none without a seo block", () => {
    expect(
      seoPlaceholderWarnings({
        server: { origin: "https://my.site" },
        seo: { description: "A real sentence" },
      }),
    ).toEqual([]);
    expect(seoPlaceholderWarnings({ server: { origin: "https://example.com" } })).toEqual([]);
  });
});
