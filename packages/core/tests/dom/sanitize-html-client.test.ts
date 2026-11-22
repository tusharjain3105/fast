import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { sanitizeHtml } from "../../src/dom/sanitize-html";
import { _setSSR } from "../../src/reactivity/env";
import { CORPUS, DEFAULT_ELEMENTS } from "./sanitize-html-corpus";

// PRD-163 task 2: the same corpus in the browser environment. sanitize-html.test.ts
// asserts the same expected strings on the server, so the two agree exactly.

const SAFE_ATTRIBUTES = new Set([
  "id",
  "class",
  "title",
  "lang",
  "dir",
  "href",
  "rel",
  "target",
  "src",
  "srcset",
  "sizes",
  "alt",
  "width",
  "height",
  "loading",
  "decoding",
  "type",
  "media",
  "colspan",
  "rowspan",
  "scope",
  "start",
  "reversed",
  "value",
  "datetime",
  "span",
  "open",
]);

describe("sanitizeHtml(): in the browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("runs with a DOM present", () => {
    expect(typeof document).toBe("object");
  });

  for (const { name, input, expected } of CORPUS) {
    it(`${name}: the same output as on the server`, () => {
      expect(String(sanitizeHtml(input))).toBe(expected);
    });
  }

  it("the browser's parse of every output holds only allowed elements and attributes", () => {
    for (const { input } of CORPUS) {
      const host = document.createElement("div");
      host.innerHTML = String(sanitizeHtml(input));
      for (const el of host.querySelectorAll("*")) {
        expect(DEFAULT_ELEMENTS.has(el.localName)).toBe(true);
        for (const attribute of el.attributes) {
          expect(SAFE_ATTRIBUTES.has(attribute.name)).toBe(true);
          if (attribute.name === "href" || attribute.name === "src") {
            expect(attribute.value).not.toMatch(/^\W*(javascript|vbscript|data):/i);
          }
        }
      }
    }
  });
});
