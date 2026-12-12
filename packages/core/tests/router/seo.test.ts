import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  absoluteUrl,
  canonicalUrl,
  resolveSeo,
  type SeoConfig,
  seoHeadHtml,
} from "../../src/router/seo";

const ORIGIN = "https://example.com";
const config: SeoConfig = { description: "Config", image: "/og.png", origin: ORIGIN };
const noop = { params: {}, data: undefined };

// ---------------------------------------------------------------------------
// Task 1: description and image resolve like titles
// ---------------------------------------------------------------------------

describe("resolveSeo(): precedence", () => {
  it("page export wins over layouts and config", () => {
    expect(
      resolveSeo({
        page: { description: "Page", image: "/page.png" },
        layouts: [{ description: "Layout", image: "/layout.png" }],
        config,
        ...noop,
      }),
    ).toEqual({ description: "Page", image: "https://example.com/page.png" });
  });

  it("the nearest layout wins over outer layouts and config", () => {
    expect(
      resolveSeo({
        page: {},
        layouts: [{ description: "Outer" }, { description: "Inner", image: "/inner.png" }],
        config,
        ...noop,
      }),
    ).toEqual({ description: "Inner", image: "https://example.com/inner.png" });
  });

  it("config is the fallback, and nothing set resolves to nothing", () => {
    expect(resolveSeo({ page: {}, layouts: [{}], config, ...noop })).toEqual({
      description: "Config",
      image: "https://example.com/og.png",
    });
    expect(resolveSeo({ page: {}, layouts: [], config: {}, ...noop })).toEqual({
      description: undefined,
      image: undefined,
    });
  });

  it("calls a function with the params and the loader data as { data }", () => {
    const description = (params: { slug: string }, ctx: { data: { summary: string } }): string =>
      `${params.slug}: ${ctx.data.summary}`;
    const image = (_params: unknown, ctx: { data: { cover: string } }): string => ctx.data.cover;
    expect(
      resolveSeo({
        page: { description, image },
        layouts: [],
        params: { slug: "hello" },
        data: { summary: "How we built it", cover: "/covers/hello.png" },
        config,
      }),
    ).toEqual({
      description: "hello: How we built it",
      image: "https://example.com/covers/hello.png",
    });
  });

  it("a layout function gets the page's params and data", () => {
    expect(
      resolveSeo({
        page: {},
        layouts: [{ description: (p: { id: string }) => `Item ${p.id}` }],
        params: { id: "7" },
        data: undefined,
        config,
      }).description,
    ).toBe("Item 7");
  });

  it("a function returning nothing falls back to the next level", () => {
    expect(
      resolveSeo({
        page: { image: () => undefined },
        layouts: [{ image: "/layout.png" }],
        config,
        ...noop,
      }).image,
    ).toBe("https://example.com/layout.png");
  });

  describe("a function that throws", () => {
    let errors: ReturnType<typeof spyOn>;
    beforeEach(() => {
      errors = spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => errors.mockRestore());

    it("falls back to the next level and logs", () => {
      expect(
        resolveSeo({
          page: {
            description: () => {
              throw new Error("boom");
            },
          },
          layouts: [],
          config,
          ...noop,
        }).description,
      ).toBe("Config");
      expect(errors).toHaveBeenCalledTimes(1);
    });
  });
});

describe("absoluteUrl(): image and page URLs", () => {
  it("resolves a path against the origin", () => {
    expect(absoluteUrl("/og.png", ORIGIN)).toBe("https://example.com/og.png");
    expect(absoluteUrl("og.png", ORIGIN)).toBe("https://example.com/og.png");
  });

  it("keeps an absolute http or https URL", () => {
    expect(absoluteUrl("https://cdn.example.org/a.png", ORIGIN)).toBe(
      "https://cdn.example.org/a.png",
    );
    expect(absoluteUrl("http://cdn.example.org/a.png", undefined)).toBe(
      "http://cdn.example.org/a.png",
    );
  });

  it("refuses javascript:, data: and other schemes, however written", () => {
    for (const bad of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "java\tscript:alert(1)",
      "data:image/png;base64,AAAA",
      "ftp://example.com/a.png",
    ]) {
      expect(absoluteUrl(bad, ORIGIN)).toBeUndefined();
    }
  });

  it("a path with no origin does not resolve", () => {
    expect(absoluteUrl("/og.png", undefined)).toBeUndefined();
  });

  it("canonicalUrl(): the pathname on the origin, nothing without one", () => {
    expect(canonicalUrl("/blog/hello", ORIGIN)).toBe("https://example.com/blog/hello");
    expect(canonicalUrl("/blog/a b", ORIGIN)).toBe("https://example.com/blog/a%20b");
    expect(canonicalUrl("/blog/hello", undefined)).toBeUndefined();
  });

  it("canonicalUrl(): drops one trailing slash, as the sitemap lists the path, but keeps /", () => {
    expect(canonicalUrl("/grp/", ORIGIN)).toBe("https://example.com/grp");
    expect(canonicalUrl("/a/b/", ORIGIN)).toBe("https://example.com/a/b");
    expect(canonicalUrl("/", ORIGIN)).toBe("https://example.com/");
  });
});

describe("seoHeadHtml(): the head tags", () => {
  it("writes every tag in the PRD's order", () => {
    expect(
      seoHeadHtml({
        title: "Hello | My App",
        description: "How we built it",
        url: "https://example.com/blog/hello",
        image: "https://example.com/covers/hello.png",
      }),
    ).toBe(
      [
        "",
        '<meta name="description" content="How we built it">',
        '<link rel="canonical" href="https://example.com/blog/hello">',
        '<meta property="og:title" content="Hello | My App">',
        '<meta property="og:description" content="How we built it">',
        '<meta property="og:url" content="https://example.com/blog/hello">',
        '<meta property="og:image" content="https://example.com/covers/hello.png">',
        '<meta property="og:type" content="website">',
        '<meta name="twitter:card" content="summary_large_image">',
      ].join("\n    "),
    );
  });

  it("leaves out a tag with no value, and the card is summary without an image", () => {
    expect(seoHeadHtml({ title: "Home" })).toBe(
      [
        "",
        '<meta property="og:title" content="Home">',
        '<meta property="og:type" content="website">',
        '<meta name="twitter:card" content="summary">',
      ].join("\n    "),
    );
  });

  it("escapes values, so a quote cannot end the attribute", () => {
    const html = seoHeadHtml({ title: `A & "B"`, description: `"><script>alert(1)</script>` });
    expect(html).toContain(
      '<meta name="description" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">',
    );
    expect(html).toContain('<meta property="og:title" content="A &amp; &quot;B&quot;">');
    // The only quotes left are the attribute delimiters: nothing broke out.
    for (const line of html.trim().split("\n")) {
      expect(line.trim()).toMatch(/^<(meta|link) [a-z]+="[^"]*" [a-z]+="[^"]*">$/);
    }
  });
});
