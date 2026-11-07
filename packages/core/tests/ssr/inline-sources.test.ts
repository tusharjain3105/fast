import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import { h } from "../../src/dom/h";
import { state } from "../../src/reactivity/state";
import {
  _attachInlineSources,
  _collectInlineSources,
  _fillMarks,
  _INLINE_MARK,
  _INLINE_SLOT,
  _inlinePolicyFor,
  _inlineSourcesOf,
  _mergeInlineSources,
  _newNonce,
  _PER_REQUEST_MARK,
  _sealInline,
  _sealUnmarked,
  _splitAtMarks,
  _trustAppScripts,
  _unmarkInline,
} from "../../src/ssr/inline-sources";
import { renderToString } from "../../src/ssr/render";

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

  it("an inline module becomes a hashed loader that inserts it, so strict-dynamic trusts its imports", () => {
    const body = `import { a } from "/a.js";\nconsole.log("<b>", a);`;
    const { html, sources } = _sealInline(
      `<script type="module"${_INLINE_MARK}>${body}</script>`,
      "hash",
    );
    const loader = /^<script>([\s\S]*)<\/script>$/.exec(html)?.[1] ?? "";
    expect(loader).not.toContain("<");
    expect(sources.scriptSrc).toEqual([sha256(body), sha256(loader)]);
    // Run against a stand-in document: the inserted script has the module's exact text.
    const created = { attributes: {} as Record<string, string>, text: "" };
    const element = {
      setAttribute: (name: string, value: string): void => {
        created.attributes[name] = value;
      },
      set textContent(value: string) {
        created.text = value;
      },
    };
    const inserted: unknown[] = [];
    const document = {
      currentScript: {
        nextSibling: null,
        parentNode: { insertBefore: (n: unknown) => inserted.push(n) },
      },
      createElement: (): typeof element => element,
    };
    new Function("document", loader)(document);
    expect(inserted).toEqual([element]);
    expect(created).toEqual({ attributes: { type: "module" }, text: body });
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

  it("marks only real tags: script and style text inside a script body is left as it is", () => {
    const body = `var a = "<script>"; var b = '<style>x{}</style>'; document.write("<script src=x></" + "script>");`;
    const old = `<script>${body}</script><style>p{}</style>`;
    const { html, sources } = _sealUnmarked(old);
    expect(html).toBe(old);
    expect(html).not.toContain(_INLINE_SLOT);
    expect(sources.scriptSrc).toEqual([sha256(body)]);
    expect(sources.styleSrc).toEqual([sha256("p{}")]);
  });

  it("leaves a script tag inside a comment or a style body alone", () => {
    const old =
      `<!-- <script>alert(1)</script> --><style>a::after{content:"<script>"}</style>` +
      `<SCRIPT>x()</SCRIPT>`;
    const { html, sources } = _sealUnmarked(old);
    expect(html).not.toContain(_INLINE_SLOT);
    expect(html).toContain("<!-- <script>alert(1)</script> -->");
    expect(sources.styleSrc).toEqual([sha256('a::after{content:"<script>"}')]);
    expect(sources.scriptSrc).toEqual([sha256("x()")]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: sources per request, for a response a middleware copied
// ---------------------------------------------------------------------------
describe("_collectInlineSources(): what a request's responses needed", () => {
  it("collects what is attached while the function runs, across awaits", async () => {
    const collected: Parameters<typeof _mergeInlineSources>[0][number][] = [];
    const sources = { scriptSrc: ["'nonce-a'"], styleSrc: ["'nonce-a'"] };
    const copy = await _collectInlineSources(collected, async () => {
      await Promise.resolve();
      const response = _attachInlineSources(new Response("x"), sources);
      return new Response(response.body, response);
    });
    expect(_inlineSourcesOf(copy)).toBeUndefined();
    expect(_mergeInlineSources(collected)).toBe(sources);
  });

  it("collects nothing outside the function, and keeps concurrent requests apart", async () => {
    _attachInlineSources(new Response("x"), { scriptSrc: ["'nonce-out'"], styleSrc: [] });
    const [a, b]: Parameters<typeof _mergeInlineSources>[0][number][][] = [[], []];
    await Promise.all([
      _collectInlineSources(a, async () => {
        await Bun.sleep(5);
        _attachInlineSources(new Response("a"), { scriptSrc: ["'nonce-a'"], styleSrc: [] });
      }),
      _collectInlineSources(b, async () => {
        _attachInlineSources(new Response("b"), { scriptSrc: ["'nonce-b'"], styleSrc: [] });
      }),
    ]);
    expect(a.flatMap((list) => list.scriptSrc)).toEqual(["'nonce-a'"]);
    expect(b.flatMap((list) => list.scriptSrc)).toEqual(["'nonce-b'"]);
  });

  it("_mergeInlineSources(): each source once; undefined for none", () => {
    expect(_mergeInlineSources([])).toBeUndefined();
    expect(
      _mergeInlineSources([
        { scriptSrc: ["'a'"], styleSrc: ["'s'"] },
        { scriptSrc: ["'a'", "'b'"], styleSrc: [] },
      ]),
    ).toEqual({ scriptSrc: ["'a'", "'b'"], styleSrc: ["'s'"] });
  });
});

// ---------------------------------------------------------------------------
// Task 3: app scripts under 'strict-dynamic'
// ---------------------------------------------------------------------------
describe("_trustAppScripts(): a JSX <script src>, decided as it renders", () => {
  const LISTED = [
    "https://cdn.example.com",
    "*.assets.example",
    "https://lib.example/v1/",
    "cdn2.example",
  ];

  async function render(props: Record<string, unknown>): Promise<string> {
    _trustAppScripts(LISTED);
    try {
      return await renderToString(() => h("main", null, h("script", props)) as Node);
    } finally {
      _trustAppScripts(null);
    }
  }

  async function expectMarked(src: unknown): Promise<void> {
    expect(await render({ src })).toContain(`${_INLINE_MARK}></script>`);
  }

  async function expectUnmarked(props: Record<string, unknown>): Promise<void> {
    expect(await render(props)).not.toContain(_INLINE_SLOT);
  }

  it("same origin: a path, a relative path, a query, a reactive value", async () => {
    await expectMarked("/js/app.js");
    await expectMarked("vendor/a.js");
    await expectMarked("/m.js?v=1&x=2");
    await expectMarked(state("/r.js"));
  });

  it("a listed origin: an exact host, a wildcard subdomain, a path prefix, a scheme-less host", async () => {
    await expectMarked("https://cdn.example.com/lib.js");
    await expectMarked("https://img.assets.example/a.js");
    await expectMarked("https://lib.example/v1/a.js");
    await expectMarked("https://cdn2.example/a.js");
  });

  it("refuses every way a value can reach another host", async () => {
    for (const src of [
      " //evil.com/x.js",
      "/\t/evil.com/x.js",
      "/\\evil.com/x.js",
      "\\\\evil.com/x.js",
      "//evil.com/x.js",
      "/\n/evil.com/x.js",
      "https://evil.example/x.js",
      "https://lib.example/v2/a.js",
      "http://cdn.example.com/lib.js",
      "http://cdn2.example/a.js",
      "https://cdn.example.com:8443/lib.js",
      "data:text/javascript,alert(1)",
      "javascript:alert(1)",
    ]) {
      await expectUnmarked({ src });
    }
  });

  it("an entity in the value is text, never decoded into another host", async () => {
    // Escaped as written, so the browser reads a path on this origin.
    for (const src of ["/&#47;evil.com/x.js", "/&sol;evil.com/x.js"]) {
      const html = await render({ src });
      expect(html).toContain(`src="${src.replace("&", "&amp;")}"`);
    }
  });

  it("an inline body, a script with its own nonce, and no trust installed stay unmarked", async () => {
    await expectUnmarked({ children: "alert(1)" });
    await expectUnmarked({ src: "/a.js", nonce: "mine" });
    expect(await renderToString(() => h("script", { src: "/a.js" }) as Node)).not.toContain(
      _INLINE_SLOT,
    );
  });

  it("refuses a mark unless the one src spelling is exactly src", async () => {
    await expectUnmarked({ SRC: "https://evil.com/x.js", src: "/ok.js" });
    await expectUnmarked({ src: "/ok.js", SRC: "https://evil.com/x.js" });
    await expectUnmarked({ Src: "/ok.js" });
    await expectUnmarked({ sRc: "/ok.js" });
    await expectUnmarked({ src: "/ok.js", sRc: "https://evil.com/x.js" });
  });

  it("an attribute name that would inject another attribute is dropped, never trusted", async () => {
    const html = await render({ 'x src="https://evil.com/x.js" y': "1", src: "/ok.js" });
    expect(html).not.toContain("evil.com");
    expect(html).toContain(`<script src="/ok.js"${_INLINE_MARK}></script>`);
  });

  it("raw HTML is never marked: duplicate src, a same-origin script, textarea and noscript text", () => {
    for (const raw of [
      `<script src="/ok.js" src="https://evil.com/x.js"></script>`,
      `<script data-x='src="/ok.js"' src="https://evil.com/x.js"></script>`,
      `<script src="/uploads/u.js"></script>`,
      `<textarea><script src="/a.js"></script></textarea>`,
      `<noscript><script src="/a.js"></script></noscript>`,
    ]) {
      for (const policy of ["nonce", "hash"] as const) {
        const { html, sources } = _sealInline(raw, policy);
        expect(html).toBe(raw);
        expect(sources.scriptSrc.filter((s) => s.startsWith("'sha256-"))).toEqual([]);
      }
    }
  });
});

describe("_sealInline(): a marked app script on each policy", () => {
  it("a nonce page puts its nonce on it; a hashed page swaps in a loader", () => {
    const marked = `<script src="/a.js"${_INLINE_MARK}></script>`;
    const nonce = _sealInline(marked, "nonce");
    expect(nonce.html).toBe(
      `<script src="/a.js" nonce="${nonceOf(nonce.sources.scriptSrc[0])}"></script>`,
    );
    const hashed = _sealInline(marked, "hash");
    const loader = /<script>([^<]*)<\/script>/.exec(hashed.html)?.[1] ?? "";
    expect(runLoader(loader)).toEqual({ attributes: { src: "/a.js" }, async: false });
  });

  it("the loader keeps async when the app wrote it", () => {
    const { html } = _sealInline(`<script async src="/a.js"${_INLINE_MARK}></script>`, "hash");
    const loader = /<script>([^<]*)<\/script>/.exec(html)?.[1] ?? "";
    expect(runLoader(loader)).toEqual({
      attributes: { async: "", src: "/a.js" },
      async: undefined,
    });
  });
});

// ---------------------------------------------------------------------------
// Task 4: a nonce dev tooling can borrow on a hashed page
// ---------------------------------------------------------------------------
describe("_sealInline(): hash, lending a nonce (fast dev)", () => {
  it("lists one nonce in script-src and style-src; per-request blocks carry it, the rest stay hashed", () => {
    const doc =
      `<style${_PER_REQUEST_MARK}>dev{}</style><style${_INLINE_MARK}>b{}</style>` +
      `<script${_INLINE_MARK}>after()</script>`;
    const { html, sources } = _sealInline(doc, "hash", { lendNonce: true });
    const nonce = nonceOf(sources.scriptSrc[0]);
    expect(nonce).not.toBe("");
    expect(html).toBe(
      `<style nonce="${nonce}">dev{}</style><style>b{}</style><script>after()</script>`,
    );
    expect(sources.scriptSrc).toEqual([`'nonce-${nonce}'`, sha256("after()")]);
    expect(sources.styleSrc).toEqual([`'nonce-${nonce}'`, sha256("b{}")]);
  });

  it("new per response; without the option a hashed page lends nothing", () => {
    const doc = `<style${_INLINE_MARK}>b{}</style>`;
    const one = _sealInline(doc, "hash", { lendNonce: true }).sources.styleSrc[0];
    const two = _sealInline(doc, "hash", { lendNonce: true }).sources.styleSrc[0];
    expect(one).not.toBe(two);
    expect(_sealInline(doc, "hash").sources.styleSrc).toEqual([sha256("b{}")]);
  });

  it("a nonce page is unchanged by it", () => {
    const { sources } = _sealInline(DOC, "nonce", { lendNonce: true });
    expect(sources.scriptSrc).toHaveLength(1);
    expect(sources.styleSrc).toEqual(sources.scriptSrc);
  });
});

describe("_unmarkInline(): markup served as data, not a document", () => {
  it("drops every mark, per request ones included, and leaves other nonces alone", () => {
    const html =
      `<script src="/a.js"${_INLINE_MARK}></script><style${_PER_REQUEST_MARK}>a{}</style>` +
      `<script nonce="own">x()</script>`;
    expect(_unmarkInline(html)).toBe(
      `<script src="/a.js"></script><style>a{}</style><script nonce="own">x()</script>`,
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-153: a shell split at its marks once, sealed per response by a join
// ---------------------------------------------------------------------------

describe("_splitAtMarks() and _fillMarks(): what _sealInline makes, without searching the shell", () => {
  const head =
    `<!doctype html><html><head><style${_INLINE_MARK}>a{}</style>` +
    `<script${_PER_REQUEST_MARK}>patch()</script></head><body>`;
  const tail = `<script type="module" src="/entry.js"${_INLINE_MARK}></script></body></html>`;

  it("a nonce: the same document as sealing it whole", () => {
    for (const content of [
      "<main>plain</main>",
      `<script src="/app.js"${_INLINE_MARK}></script>`,
    ]) {
      const sealed = _sealInline(head + content + tail, "nonce");
      const source = sealed.sources.scriptSrc[0] ?? "";
      const attribute = ` nonce="${source.slice("'nonce-".length, -1)}"`;
      const joined =
        _splitAtMarks(head).join(attribute) +
        _fillMarks(content, attribute) +
        _splitAtMarks(tail).join(attribute);
      expect(joined).toBe(sealed.html);
      expect(joined).not.toContain(_INLINE_SLOT);
    }
  });

  it("joined with nothing: the same document as _unmarkInline", () => {
    const content = `<p>x</p><style${_INLINE_MARK}>b{}</style>`;
    const joined =
      _splitAtMarks(head).join("") + _unmarkInline(content) + _splitAtMarks(tail).join("");
    expect(joined).toBe(_unmarkInline(head + content + tail));
  });

  it("a part with no mark is one piece; _newNonce is fresh each call", () => {
    expect(_splitAtMarks("<p>none</p>")).toEqual(["<p>none</p>"]);
    expect(_fillMarks("<p>none</p>", ' nonce="n"')).toBe("<p>none</p>");
    expect(_newNonce()).not.toBe(_newNonce());
    expect(_newNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

// ---------------------------------------------------------------------------
// PRD-69 review: a built page's <link rel="modulepreload"> tags are covered too
// ---------------------------------------------------------------------------
describe("_sealInline(): marked modulepreload links", () => {
  const LINKS =
    `<link rel="modulepreload" href="/routes/a-1.js"${_INLINE_MARK}>` +
    `<link rel="modulepreload" href="/routes/_layout-2.js"${_INLINE_MARK}>`;
  const PAGE = `<html><body>${LINKS}<script type="module" src="/e.js"${_INLINE_MARK}></script></body></html>`;

  it("nonce: each link carries the response's nonce", () => {
    const { html, sources } = _sealInline(PAGE, "nonce");
    const nonce = nonceOf(sources.scriptSrc[0]);
    expect(html).toContain(`<link rel="modulepreload" href="/routes/a-1.js" nonce="${nonce}">`);
    expect(html).toContain(
      `<link rel="modulepreload" href="/routes/_layout-2.js" nonce="${nonce}">`,
    );
    expect(html).not.toContain(_INLINE_SLOT);
  });

  it("hash: the links are added by a hashed script, which the policy lists", () => {
    const { html, sources } = _sealInline(PAGE, "hash");
    expect(html).not.toContain(_INLINE_SLOT);
    expect(html).not.toContain("<link");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    const loader = scripts.find((body) => body.includes("modulepreload"));
    expect(loader).toBeDefined();
    expect(loader).toContain('"/routes/a-1.js"');
    expect(loader).toContain('"/routes/_layout-2.js"');
    expect(sources.scriptSrc).toContain(sha256(loader ?? ""));
  });

  it("unmarked: the marks go and the links stay", () => {
    expect(_unmarkInline(LINKS)).toBe(
      '<link rel="modulepreload" href="/routes/a-1.js"><link rel="modulepreload" href="/routes/_layout-2.js">',
    );
  });
});
