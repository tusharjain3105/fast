import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { escapeAttr, escapeHtml, Fragment, h } from "../../src/dom/h";
import { _setSSRStringMode } from "../../src/reactivity/env";

// The single-pass escapers must produce exactly what the chained replaces did:
// text escapes &, < and > only; attribute values escape & and " only.

function oldEscapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function oldEscapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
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

describe("escapeHtml() - single pass", () => {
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

// ---------------------------------------------------------------------------
// Task 6: object children are text, not markup
// ---------------------------------------------------------------------------

describe("h() - object children in string mode", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("escapes an Error child instead of inlining its message as markup", () => {
    const error = new Error("<script>alert(1)</script>");
    const html = String(h("p", null, error as unknown as Node));
    expect(html).toBe("<p>Error: &lt;script&gt;alert(1)&lt;/script&gt;</p>");
  });

  it("escapes an object child inside a fragment", () => {
    const html = String(h(Fragment, null, { toString: () => "<b>x</b>" } as unknown as Node));
    expect(html).toBe("&lt;b&gt;x&lt;/b&gt;");
  });

  it("keeps rendered markup raw", () => {
    const html = String(h("div", null, h("b", null, "x")));
    expect(html).toBe("<div><b>x</b></div>");
  });
});

describe("escapeAttr() - single pass", () => {
  it("matches the chained replaces on every sample", () => {
    for (const sample of [...SAMPLES, ...randomStrings(500)]) {
      expect(escapeAttr(sample)).toBe(oldEscapeAttr(sample));
    }
  });

  it("escapes < and > so tag-shaped text in a value cannot match a whole-page regex", () => {
    expect(escapeAttr("<!--/dynamic-hole:d0--><form action='/x'>")).not.toMatch(/[<>]/);
  });
});
