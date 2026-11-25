import { describe, expect, it } from "bun:test";

import { sanitizeHtml } from "../../core/src/dom/sanitize-html";
import { transform } from "../src/index";
import { compileMarkdown, markdownSlug, markdownToJsx } from "../src/markdown";

// PRD-164 task 1: a .md file compiles to a module whose default export renders the
// document as Fast JSX, with `meta` (frontmatter) and `headings` beside it.

function jsx(markdown: string): string {
  return markdownToJsx(markdown, { sanitizeHtml }).jsx;
}

// ---------------------------------------------------------------------------
// Task 1: one fixture per Markdown feature Bun.markdown supports
// ---------------------------------------------------------------------------

describe("markdownToJsx(): block elements", () => {
  it("headings carry their slug id", () => {
    expect(jsx("# Hello\n\n## World\n\n###### Six")).toBe(
      ['<h1 id="hello">Hello</h1>', '<h2 id="world">World</h2>', '<h6 id="six">Six</h6>'].join(
        "\n",
      ),
    );
  });

  it("paragraphs keep soft line breaks as text and hard breaks as <br />", () => {
    expect(jsx("One\ntwo\n\nThree  \nfour")).toBe(
      ['<p>{"One\\ntwo"}</p>', "<p>Three<br />four</p>"].join("\n"),
    );
  });

  it("emphasis, strong and strikethrough", () => {
    expect(jsx("*a* __b__ ~~c~~")).toBe(
      '<p><em>a</em>{" "}<strong>b</strong>{" "}<del>c</del></p>',
    );
  });

  it("unordered and ordered lists, nested, with an ordered start", () => {
    expect(jsx("- a\n  - b\n- c\n\n3. x\n4. y")).toBe(
      [
        "<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>",
        '<ol start="3"><li>x</li><li>y</li></ol>',
      ].join("\n"),
    );
  });

  it("task lists render a disabled checkbox", () => {
    expect(jsx("- [x] done\n- [ ] todo")).toBe(
      '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled checked />done</li>' +
        '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled />todo</li></ul>',
    );
  });

  it("tables keep column alignment", () => {
    expect(jsx("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |")).toBe(
      "<table><thead><tr>" +
        '<th align="left">a</th><th align="center">b</th><th align="right">c</th>' +
        "</tr></thead><tbody><tr>" +
        '<td align="left">1</td><td align="center">2</td><td align="right">3</td>' +
        "</tr></tbody></table>",
    );
  });

  it("a code fence keeps its language as a class on <code>, and its text exactly", () => {
    expect(jsx("```ts\nconst a = { b: 1 } < 2;\n```")).toBe(
      '<pre><code class="language-ts">{"const a = { b: 1 } < 2;\\n"}</code></pre>',
    );
  });

  it("a fence without a language, and an indented block, have a bare <code>", () => {
    expect(jsx("```\nplain\n```\n\n    indented")).toBe(
      ['<pre><code>{"plain\\n"}</code></pre>', '<pre><code>{"indented\\n"}</code></pre>'].join(
        "\n",
      ),
    );
  });

  it("blockquotes and horizontal rules", () => {
    expect(jsx("> quoted\n> text\n\n---")).toBe(
      ['<blockquote><p>{"quoted\\ntext"}</p></blockquote>', "<hr />"].join("\n"),
    );
  });

  it("footnotes are not supported by Bun.markdown: a definition reads as a link reference", () => {
    expect(jsx("Note[^1].\n\n[^1]: Text.")).toBe('<p>Note<a href="Text.">^1</a>.</p>');
  });
});

describe("markdownToJsx(): inline elements", () => {
  it("inline code keeps its text", () => {
    expect(jsx("Use `a < b` here")).toBe('<p>Use <code>{"a < b"}</code> here</p>');
  });

  it("links keep their URL and title", () => {
    expect(jsx('[docs](https://fast.dev/docs "The docs") [rel](./a) [hash](#top)')).toBe(
      '<p><a href="https://fast.dev/docs" title="The docs">docs</a>{" "}<a href="./a">rel</a>{" "}' +
        '<a href="#top">hash</a></p>',
    );
  });

  it("mailto links and GFM autolinks", () => {
    expect(jsx("[mail](mailto:a@b.c) https://fast.dev")).toBe(
      '<p><a href="mailto:a@b.c">mail</a>{" "}<a href="https://fast.dev">https://fast.dev</a></p>',
    );
  });

  it("images keep src, alt and title", () => {
    expect(jsx('![A *cat*](/cat.png "Cat")')).toBe(
      '<p><img src="/cat.png" alt="A cat" title="Cat" /></p>',
    );
  });

  it("text that is JSX syntax is a string literal", () => {
    expect(jsx("a {b} &lt;c&gt; &amp; d")).toBe('<p>{"a {b} <c> & d"}</p>');
  });

  it("non-ASCII text is a string literal", () => {
    expect(jsx("Café")).toBe('<p>{"Café"}</p>');
  });
});

describe("markdownToJsx(): URLs", () => {
  it("drops a javascript: link's URL and keeps its text", () => {
    expect(jsx("[x](javascript:alert(1)) [y](JaVaScRiPt:alert(1))")).toBe(
      '<p><a>x</a>{" "}<a>y</a></p>',
    );
  });

  it("drops data:, vbscript: and protocol-relative URLs", () => {
    expect(jsx("[a](data:text/html,x) [b](vbscript:x) [c](//evil.example)")).toBe(
      '<p><a>a</a>{" "}<a>b</a>{" "}<a>c</a></p>',
    );
  });

  it("drops an image whose src is not allowed", () => {
    expect(jsx("before ![x](javascript:alert(1)) after")).toBe("<p>before  after</p>");
  });
});

// ---------------------------------------------------------------------------
// Task 1: raw HTML goes through sanitizeHtml
// ---------------------------------------------------------------------------

describe("markdownToJsx(): raw HTML", () => {
  it("keeps allowed inline HTML as JSX", () => {
    expect(jsx("Press <kbd>Ctrl</kbd> now")).toBe("<p>Press <kbd>Ctrl</kbd> now</p>");
  });

  it("an HTML block wraps the Markdown between its tags", () => {
    expect(jsx('<div class="note">\n\n*hi*\n\n</div>')).toBe(
      '<div class="note">{"\\n"}<p><em>hi</em></p></div>',
    );
  });

  it("a <script> and an onclick never reach the output", () => {
    const out = jsx(
      '<div onclick="steal()">x<script>alert(1)</script></div>\n\nText <span onclick="y()">s</span>',
    );
    expect(out).not.toContain("script");
    expect(out).not.toContain("alert");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("steal");
    expect(out).toContain("<div>x</div>");
    expect(out).toContain("<span>s</span>");
  });

  it("raw HTML links lose a javascript: URL", () => {
    expect(jsx('<a href="javascript:alert(1)">x</a>')).toBe("<p><a>x</a></p>");
  });

  it("an HTML comment is dropped", () => {
    expect(jsx("a <!-- hidden --> b")).toBe("<p>a  b</p>");
  });

  it("without a sanitizer, raw HTML is dropped, never inserted", () => {
    const out = markdownToJsx("a <b onclick='x()'>b</b>\n\n<script>alert(1)</script>").jsx;
    expect(out).toBe("<p>a b</p>");
  });

  it("escaped tags are text, not HTML", () => {
    expect(jsx("\\<b> and `<i>`")).toBe('<p>{"<b> and "}<code>{"<i>"}</code></p>');
  });
});

// ---------------------------------------------------------------------------
// Task 1: heading ids and the headings export
// ---------------------------------------------------------------------------

describe("markdownSlug(): GitHub-style ids", () => {
  it("lower-cases, drops punctuation and joins words with hyphens", () => {
    expect(markdownSlug("Hello, World!")).toBe("hello-world");
    expect(markdownSlug("C++ & Rust")).toBe("c--rust");
    expect(markdownSlug("  Spaced   out ")).toBe("spaced---out");
    expect(markdownSlug("snake_case and-dash")).toBe("snake_case-and-dash");
    expect(markdownSlug("Café Über")).toBe("café-über");
  });
});

describe("markdownToJsx(): headings", () => {
  it("lists every heading with its depth, text and id", () => {
    const { headings } = markdownToJsx("# One *two*\n\n## `code` three\n\ntext\n\n### Four");
    expect(headings).toEqual([
      { depth: 1, text: "One two", id: "one-two" },
      { depth: 2, text: "code three", id: "code-three" },
      { depth: 3, text: "Four", id: "four" },
    ]);
  });

  it("deduplicates repeated ids with -1, -2", () => {
    const { headings, jsx: out } = markdownToJsx("# Intro\n\n## Intro\n\n### Intro");
    expect(headings.map((h) => h.id)).toEqual(["intro", "intro-1", "intro-2"]);
    expect(out).toContain('<h2 id="intro-1">Intro</h2>');
  });

  it("a heading with no word characters still gets an id", () => {
    expect(markdownToJsx("# !!!").headings[0]?.id).toBe("section");
  });
});

// ---------------------------------------------------------------------------
// Task 1: frontmatter and the generated module
// ---------------------------------------------------------------------------

describe("compileMarkdown(): frontmatter", () => {
  it("parses YAML frontmatter into meta", () => {
    const { meta } = compileMarkdown(
      "/app/post.md",
      "---\ntitle: Quiet\ndate: 2026-11-18\ntags: [design, ux]\ndraft: false\n---\n\n# Quiet\n",
    );
    expect(meta).toEqual({
      title: "Quiet",
      date: "2026-11-18",
      tags: ["design", "ux"],
      draft: false,
    });
  });

  it("meta is {} without frontmatter", () => {
    expect(compileMarkdown("/app/post.md", "# Title\n").meta).toEqual({});
    expect(compileMarkdown("/app/post.md", "---\n---\nBody\n").meta).toEqual({});
  });

  it("a leading --- with no closing line is a horizontal rule, not frontmatter", () => {
    const { meta, code } = compileMarkdown("/app/post.md", "---\n\nText\n");
    expect(meta).toEqual({});
    expect(code).toContain("<hr />");
  });

  it("invalid YAML is an error naming the file and the line", () => {
    const source = "---\ntitle: Fine\ntags: [a, b\nmore: x\n---\n# T\n";
    expect(() => compileMarkdown("/app/content/post.md", source)).toThrow(
      /\/app\/content\/post\.md:3:1: invalid YAML frontmatter/,
    );
    expect(() => compileMarkdown("/app/post.md", "---\na: 1\nb: : c\n---\n")).toThrow(
      /\/app\/post\.md:3:1: invalid YAML frontmatter/,
    );
  });

  it("frontmatter that is not a mapping is an error", () => {
    expect(() => compileMarkdown("/app/post.md", "---\n- a\n- b\n---\n")).toThrow(
      "/app/post.md:2:1: the frontmatter must be key: value pairs",
    );
  });
});

describe("compileMarkdown(): the module", () => {
  const source = "---\ntitle: Hello\n---\n\n# Hello\n\nSome **bold** text.\n";

  it("exports meta, headings and a default component named after the file", () => {
    const { code } = compileMarkdown("/app/content/quiet-interfaces.md", source);
    expect(code).toContain('export const meta: Record<string, unknown> = {"title":"Hello"};');
    expect(code).toContain(
      'export const headings: { depth: number; text: string; id: string }[] = [{"depth":1,"text":"Hello","id":"hello"}];',
    );
    expect(code).toContain("export default function QuietInterfaces(");
    expect(code).toContain('<h1 id="hello">Hello</h1>');
  });

  it("renders the static branch unless components are passed", () => {
    const { code } = compileMarkdown("/app/a.md", source);
    expect(code).toContain("if (components == null)");
    expect(code).toContain('<C.h1 id="hello">Hello</C.h1>');
    expect(code).toContain("<C.strong>bold</C.strong>");
  });

  it("a file name that is not an identifier still names a component", () => {
    expect(compileMarkdown("/app/2026 notes.md", "x").code).toContain(
      "export default function Md2026Notes(",
    );
  });

  it("transform() compiles a .md file through the JSX pipeline", () => {
    const { code } = transform("/app/hello.md", source, { sanitizeHtml });
    expect(code).toContain("export default function Hello(");
    expect(code).not.toContain("# Hello");
  });

  it("transform() with ssr compiles the markup to static templates", () => {
    const { code, ssrFallback } = transform("/app/hello.md", source, { ssr: true, sanitizeHtml });
    expect(ssrFallback).toBeUndefined();
    expect(code).toContain("__fastSsrStatic(");
  });

  it("dev source tags name the .md file at line 1: the module's lines are not the file's", () => {
    const { code } = transform("/app/content/hello.md", source, {
      root: "/app",
      devtools: true,
      hmr: true,
      sanitizeHtml,
    });
    expect(code).toContain('<h1 data-fast-src="content/hello.md:1"');
    expect(code).not.toMatch(/hello\.md:[02-9]/);
    expect(code).toContain('Hello.__fastId = "content/hello.md#Hello"');
  });

  it("the parser never appears in the output", () => {
    const { code } = transform("/app/hello.md", source, { sanitizeHtml });
    expect(code).not.toContain("Bun.markdown");
    expect(code).not.toContain("sanitizeHtml");
  });
});
