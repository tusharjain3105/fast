import { describe, expect, it } from "bun:test";

import { escapeAttr, escapeHtml } from "../../src/dom/h";

// The single-pass escapers must produce exactly what the chained replaces did:
// text escapes &, < and > only; attribute values escape & and " only.

function oldEscapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function oldEscapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

const SAMPLES = [
  "",
  "plain",
  "&",
  "<>",
  "\"quoted\" and 'single'",
  "Item 7 & <more>",
  "&amp; already",
  "a&b<c>d\"e'f",
  "<<<>>>&&&",
  "trailing &",
  "& leading",
  "café 😀 &  ",
];

// Deterministic random strings over the characters that matter.
function randomStrings(count: number): string[] {
  const alphabet = ["a", "&", "<", ">", '"', "'", " ", "é", "😀"];
  let seed = 7;
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    let text = "";
    const length = i % 17;
    for (let j = 0; j < length; j++) {
      seed = (seed * 16807) % 2147483647;
      text += alphabet[seed % alphabet.length];
    }
    strings.push(text);
  }
  return strings;
}

// ---------------------------------------------------------------------------
// Task 1: single-pass escaping
// ---------------------------------------------------------------------------

describe("escapeHtml() — single pass", () => {
  it("matches the chained replaces on every sample", () => {
    for (const sample of [...SAMPLES, ...randomStrings(500)]) {
      expect(escapeHtml(sample)).toBe(oldEscapeHtml(sample));
    }
  });

  it("returns the same string when nothing needs escaping", () => {
    const text = 'nothing to escape here, "quotes" stay';
    expect(escapeHtml(text)).toBe(text);
  });
});

describe("escapeAttr() — single pass", () => {
  it("matches the chained replaces on every sample", () => {
    for (const sample of [...SAMPLES, ...randomStrings(500)]) {
      expect(escapeAttr(sample)).toBe(oldEscapeAttr(sample));
    }
  });
});
