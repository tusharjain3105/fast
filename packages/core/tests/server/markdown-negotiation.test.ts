import { describe, expect, it } from "bun:test";

import {
  type FormatDecision,
  type FormatOptions,
  negotiateFormat,
} from "../../src/server/markdown-negotiation";

// PRD-165 task 1: one function decides html or markdown from the path suffix and Accept.

const TWINS = new Set(["/docs/intro", "/about"]);

function options(overrides: Partial<FormatOptions> = {}): FormatOptions {
  return { enabled: true, hasTwin: (path) => TWINS.has(path), ...overrides };
}

function decide(
  pathname: string,
  headers: Record<string, string> = {},
  overrides: Partial<FormatOptions> = {},
): FormatDecision {
  return negotiateFormat(pathname, new Headers(headers), options(overrides));
}

function accepts(accept: string): "html" | "markdown" | "not-found" {
  return decide("/about", { Accept: accept }).format;
}

// ---------------------------------------------------------------------------
// Task 1: the .md suffix
// ---------------------------------------------------------------------------

describe("negotiateFormat(): the .md suffix", () => {
  it("a twin: markdown, for the page path without the suffix", () => {
    expect(decide("/docs/intro.md")).toEqual({ format: "markdown", pathname: "/docs/intro" });
  });

  it("no twin: not-found, whatever Accept says", () => {
    expect(decide("/pricing.md").format).toBe("not-found");
    expect(decide("/pricing.md", { Accept: "text/html" }).format).toBe("not-found");
    expect(decide("/pricing.md", { Accept: "text/markdown" }).format).toBe("not-found");
  });

  it("a browser navigation still gets the .md URL", () => {
    expect(decide("/about.md", { "Sec-Fetch-Dest": "document", Accept: "text/html" }).format).toBe(
      "markdown",
    );
  });

  it("ignores Accept: a .md URL is markdown for a client that asks for html", () => {
    expect(decide("/about.md", { Accept: "text/html" }).format).toBe("markdown");
  });

  it("is not a suffix on a bare .md or a trailing slash", () => {
    expect(decide("/.md").format).toBe("html");
    expect(decide("/about.md/").format).toBe("html");
  });

  it("only the final .md counts: /about.md.md asks for the page /about.md", () => {
    expect(decide("/about.md.md")).toEqual({ format: "not-found", pathname: "/about.md" });
  });

  it("looks the twin up by the path without the suffix", () => {
    const asked: string[] = [];
    decide("/docs/intro.md", {}, { hasTwin: (path) => (asked.push(path), true) });
    expect(asked).toEqual(["/docs/intro"]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: Accept
// ---------------------------------------------------------------------------

describe("negotiateFormat(): Accept", () => {
  it("text/markdown alone: markdown", () => {
    expect(accepts("text/markdown")).toBe("markdown");
  });

  it("is case-insensitive and ignores media type parameters", () => {
    expect(accepts("TEXT/Markdown; charset=utf-8")).toBe("markdown");
  });

  it("a tie goes to list order", () => {
    expect(accepts("text/markdown, text/html")).toBe("markdown");
    expect(accepts("text/html, text/markdown")).toBe("html");
  });

  it("a higher q-value wins over list order", () => {
    expect(accepts("text/html;q=0.9, text/markdown")).toBe("markdown");
    expect(accepts("text/markdown;q=0.5, text/html")).toBe("html");
    expect(accepts("text/html, text/markdown;q=0.9")).toBe("html");
  });

  it("q=0 refuses a type", () => {
    expect(accepts("text/markdown;q=0")).toBe("html");
    expect(accepts("text/markdown;q=0, text/html")).toBe("html");
    expect(accepts("text/html;q=0, text/markdown")).toBe("markdown");
  });

  it("a malformed q-value never selects markdown", () => {
    expect(accepts("text/markdown;q=high, text/html")).toBe("html");
  });

  it("a bare */* stays html", () => {
    expect(accepts("*/*")).toBe("html");
  });

  it("text/* alone stays html: markdown has to be named", () => {
    expect(accepts("text/*")).toBe("html");
  });

  it("markdown named ahead of */* wins; */* ahead of it does not", () => {
    expect(accepts("text/markdown, */*")).toBe("markdown");
    expect(accepts("*/*, text/markdown")).toBe("html");
  });

  it("a wildcard q applies to html when html is not named", () => {
    expect(accepts("text/markdown;q=0.4, */*;q=0.8")).toBe("html");
    expect(accepts("text/markdown, */*;q=0.8")).toBe("markdown");
  });

  it("the most specific range sets html's q-value", () => {
    expect(accepts("text/markdown;q=0.5, text/*;q=0.9, text/html;q=0.1")).toBe("markdown");
  });

  it("Claude Code's Accept header: markdown first, html and */* after", () => {
    expect(accepts("text/markdown, text/html, */*")).toBe("markdown");
  });

  it("other types and an absent header are html", () => {
    expect(accepts("application/json")).toBe("html");
    expect(accepts("")).toBe("html");
    expect(decide("/about").format).toBe("html");
  });

  it("no twin: Accept falls back to html", () => {
    expect(decide("/pricing", { Accept: "text/markdown" })).toEqual({
      format: "html",
      pathname: "/pricing",
    });
  });

  it("does not look a twin up for an Accept that asks for html", () => {
    const asked: string[] = [];
    const hasTwin = (path: string): boolean => (asked.push(path), true);
    decide("/about", { Accept: "text/html" }, { hasTwin });
    decide("/about", {}, { hasTwin });
    expect(asked).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: browser navigations and Fast navigations
// ---------------------------------------------------------------------------

describe("negotiateFormat(): who is asking", () => {
  it("a browser navigation never gets markdown from Accept alone", () => {
    const headers = { "Sec-Fetch-Dest": "document", Accept: "text/markdown" };
    expect(decide("/about", headers).format).toBe("html");
  });

  it("a fetch() that sets Accept gets markdown", () => {
    expect(decide("/about", { "Sec-Fetch-Dest": "empty", Accept: "text/markdown" }).format).toBe(
      "markdown",
    );
  });

  it("a client with no Sec-Fetch-Dest (curl, agents) gets markdown", () => {
    expect(decide("/about", { Accept: "text/markdown" }).format).toBe("markdown");
  });

  it("an empty Sec-Fetch-Dest counts as absent, as getRequestType reads it", () => {
    expect(decide("/about", { "Sec-Fetch-Dest": "", Accept: "text/markdown" }).format).toBe(
      "markdown",
    );
  });

  it("a Fast navigation always gets its partial, not markdown", () => {
    expect(decide("/about", { "X-Fast-Nav": "1", Accept: "text/markdown" }).format).toBe("html");
  });
});

// ---------------------------------------------------------------------------
// Task 1: the off switch
// ---------------------------------------------------------------------------

describe("negotiateFormat(): markdown: false", () => {
  it("removes the .md URL: the path is left as it was, answered as html", () => {
    expect(decide("/docs/intro.md", {}, { enabled: false })).toEqual({
      format: "html",
      pathname: "/docs/intro.md",
    });
  });

  it("removes the Accept branch", () => {
    expect(decide("/about", { Accept: "text/markdown" }, { enabled: false }).format).toBe("html");
  });

  it("runs no twin lookup", () => {
    let asked = 0;
    const hasTwin = (): boolean => (asked++, true);
    decide("/about.md", {}, { enabled: false, hasTwin });
    decide("/about", { Accept: "text/markdown" }, { enabled: false, hasTwin });
    expect(asked).toBe(0);
  });
});
