import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import {
  _attachInlineSources,
  _INLINE_MARK,
  _INLINE_SLOT,
  _inlinePolicyFor,
  _inlineSourcesOf,
  _PER_REQUEST_MARK,
  _sealInline,
  _sealUnmarked,
} from "../../src/ssr/inline-sources";

// PRD-77 FR2: every inline script and style Fast emits carries the response's
// nonce or matches one of its hashes. Fast marks its own blocks while it builds
// the document; sealing turns each mark into the response's nonce, or drops it
// and hashes the block's bytes.

function sha256(text: string): string {
  return `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
}

function nonceOf(source: string | undefined): string {
  return /^'nonce-(.+)'$/.exec(source ?? "")?.[1] ?? "";
}

const STATE = `<script id="fast-state" type="application/json">{"a":1}</script>`;

const DOC =
  `<html><head><style${_INLINE_MARK}>a{color:red}</style>` +
  `<script type="importmap"${_INLINE_MARK}>{"imports":{}}</script></head>` +
  `<body><div id="root"><p>hi</p>${STATE}</div>` +
  `<script type="module" src="/x.js?a=1&amp;b=2"${_INLINE_MARK}></script>` +
  `<script src="/user.js"></script><script${_INLINE_MARK}>console.log(1)</script></body></html>`;

// Runs a loader's body against a stand-in document; returns the script it inserts.
function runLoader(body: string): { attributes: Record<string, string>; async: unknown } {
  const created = { attributes: {} as Record<string, string>, async: undefined as unknown };
  const inserted: unknown[] = [];
  const element = {
    setAttribute: (name: string, value: string): void => {
      created.attributes[name] = value;
    },
    set async(value: unknown) {
      created.async = value;
    },
  };
  const current = {
    nextSibling: "next",
    parentNode: {
      insertBefore: (node: unknown, before: unknown): void => {
        inserted.push(node, before);
      },
    },
  };
  const document = { currentScript: current, createElement: (): typeof element => element };
  new Function("document", body)(document);
  expect(inserted).toEqual([element, "next"]);
  return created;
}

// ---------------------------------------------------------------------------
// Task 2: nonces for ssr and client pages
// ---------------------------------------------------------------------------
describe("_sealInline(): nonce", () => {
  it("puts one fresh nonce on every marked script and style", () => {
    const { html, sources } = _sealInline(DOC, "nonce");
    const nonce = nonceOf(sources.scriptSrc[0]);
    expect(sources.scriptSrc).toEqual([`'nonce-${nonce}'`]);
    expect(sources.styleSrc).toEqual([`'nonce-${nonce}'`]);
    expect(html).not.toContain(_INLINE_SLOT);
    expect(html.split(`nonce="${nonce}"`)).toHaveLength(5);
    expect(html).toContain(
      `<script type="module" src="/x.js?a=1&amp;b=2" nonce="${nonce}"></script>`,
    );
    expect(html).toContain(`<script src="/user.js"></script>`);
    expect(html).toContain(STATE);
  });

  it("a block made per request takes the same nonce", () => {
    const { html, sources } = _sealInline(
      `<script${_PER_REQUEST_MARK}>patch()</script><style${_INLINE_MARK}>b{}</style>`,
      "nonce",
    );
    const nonce = nonceOf(sources.scriptSrc[0]);
    expect(html).toBe(
      `<script nonce="${nonce}">patch()</script><style nonce="${nonce}">b{}</style>`,
    );
  });

  it("the nonce is crypto random: base64 of at least 128 bits, new for every response", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const nonce = nonceOf(_sealInline(DOC, "nonce").sources.scriptSrc[0]);
      expect(nonce).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
      expect(Buffer.from(nonce, "base64").length).toBeGreaterThanOrEqual(16);
      seen.add(nonce);
    }
    expect(seen.size).toBe(50);
  });

  it("leaves an inline block Fast did not mark without a nonce", () => {
    const forged = `<script nonce="${_INLINE_SLOT.slice(1)}">alert(1)</script><script>alert(2)</script>`;
    const { html } = _sealInline(`${forged}<script${_INLINE_MARK}>ok()</script>`, "nonce");
    expect(html.startsWith(forged)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 2: hashes for static, isr and ppr pages
// ---------------------------------------------------------------------------
describe("_sealInline(): hash", () => {
  it("drops the marks and lists a sha256 of each block's bytes, scripts and styles apart", () => {
    const { html, sources } = _sealInline(DOC, "hash");
    expect(html).not.toContain("nonce=");
    expect(html).toContain(`<style>a{color:red}</style>`);
    expect(html).toContain(STATE);
    expect(html).toContain(`<script src="/user.js"></script>`);
    expect(html).not.toContain(`src="/x.js`);
    expect(sources.styleSrc).toEqual([sha256("a{color:red}")]);
    expect(sources.scriptSrc).toHaveLength(3);
    expect(sources.scriptSrc[0]).toBe(sha256(`{"imports":{}}`));
    expect(sources.scriptSrc[2]).toBe(sha256("console.log(1)"));
  });

  it("an external script becomes a hashed inline loader that inserts it with the same attributes", () => {
    const { html, sources } = _sealInline(DOC, "hash");
    const loader =
      /<script>(\(function\(\)\{[^<]*)<\/script><script src="\/user.js">/.exec(html)?.[1] ?? "";
    expect(sources.scriptSrc[1]).toBe(sha256(loader));
    expect(runLoader(loader)).toEqual({
      attributes: { type: "module", src: "/x.js?a=1&b=2" },
      async: false,
    });
  });

  it("hashes the bytes as UTF-8 and lists a repeated block once", () => {
    const block = `<script${_INLINE_MARK}>console.log("⚡ é")</script>`;
    const { sources } = _sealInline(block + block, "hash");
    expect(sources.scriptSrc).toEqual([sha256(`console.log("⚡ é")`)]);
    expect(sources.styleSrc).toEqual([]);
  });

  it("a block made per request gets a nonce on a hashed page, listed beside the hashes", () => {
    const doc =
      `<style${_INLINE_MARK}>b{}</style><script${_PER_REQUEST_MARK}>patch()</script>` +
      `<script${_INLINE_MARK}>after()</script>`;
    const first = _sealInline(doc, "hash");
    const second = _sealInline(doc, "hash");
    const nonce = nonceOf(first.sources.scriptSrc[0]);
    expect(nonce).not.toBe("");
    expect(first.html).toBe(
      `<style>b{}</style><script nonce="${nonce}">patch()</script><script>after()</script>`,
    );
    expect(first.sources.scriptSrc).toEqual([`'nonce-${nonce}'`, sha256("after()")]);
    expect(first.sources.styleSrc).toEqual([sha256("b{}")]);
    expect(second.sources.scriptSrc[0]).not.toBe(first.sources.scriptSrc[0]);
  });

  it("a page with no marked block needs nothing", () => {
    expect(_sealInline("<p>hi</p>", "hash").sources).toEqual({ scriptSrc: [], styleSrc: [] });
  });
});

describe("_inlinePolicyFor(): by render mode", () => {
  it("static, isr and ppr are hashed; ssr and client get a nonce", () => {
    expect(_inlinePolicyFor("static")).toBe("hash");
    expect(_inlinePolicyFor("isr")).toBe("hash");
    expect(_inlinePolicyFor("ppr")).toBe("hash");
    expect(_inlinePolicyFor("ssr")).toBe("nonce");
    expect(_inlinePolicyFor("client")).toBe("nonce");
  });
});

describe("_inlineSourcesOf(): per response", () => {
  it("returns what was attached to that response, and nothing for another", () => {
    const sources = { scriptSrc: ["'nonce-a'"], styleSrc: [] };
    const response = _attachInlineSources(new Response("x"), sources);
    expect(_inlineSourcesOf(response)).toBe(sources);
    expect(_inlineSourcesOf(new Response("x"))).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Task 2: pre-rendered pages from a build that wrote no hashes
// ---------------------------------------------------------------------------
describe("_sealUnmarked(): a page built before the marks", () => {
  it("hashes every inline script and style, turns external scripts into loaders, skips JSON", () => {
    const old =
      `<style>a{}</style><div id="root">${STATE}</div>` +
      `<script type="module" src="/.fast/dist/client-entry.js"></script>`;
    const { html, sources } = _sealUnmarked(old);
    expect(html).toContain(`<style>a{}</style>`);
    expect(html).toContain(STATE);
    expect(html).not.toContain('client-entry.js"></script>');
    expect(sources.styleSrc).toEqual([sha256("a{}")]);
    const loader = /<\/div><script>([^<]*)<\/script>$/.exec(html)?.[1] ?? "";
    expect(sources.scriptSrc).toEqual([sha256(loader)]);
    expect(runLoader(loader).attributes).toEqual({
      type: "module",
      src: "/.fast/dist/client-entry.js",
    });
  });
});
