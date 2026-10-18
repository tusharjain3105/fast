import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileIconImports } from "../src/icons";
import { transform } from "../src/index";
import { parseSvgDocument, parseSvgMarkup } from "../src/svg";

// ---------------------------------------------------------------------------
// Task 3: the SVG parser, and what it strips
// ---------------------------------------------------------------------------

describe("parseSvgMarkup(): elements, attributes and text", () => {
  it("reads nested and self-closing elements", () => {
    expect(parseSvgMarkup('<g fill="none"><path d="M0 0"/><circle r=\'2\'></circle></g>')).toEqual([
      [
        "g",
        { fill: "none" },
        [
          ["path", { d: "M0 0" }, []],
          ["circle", { r: "2" }, []],
        ],
      ],
    ]);
  });

  it("decodes entities in text and attributes", () => {
    expect(parseSvgMarkup('<text x="a&amp;b">1 &lt; 2 &#65;&#x42;</text>')).toEqual([
      ["text", { x: "a&b" }, ["1 < 2 AB"]],
    ]);
  });

  it("skips comments, the XML declaration and the doctype", () => {
    const root = parseSvgDocument(
      '<?xml version="1.0"?>\n<!DOCTYPE svg>\n<!-- logo -->\n<svg viewBox="0 0 1 1"><rect/></svg>\n',
    );
    expect(root).toEqual(["svg", { viewBox: "0 0 1 1" }, [["rect", {}, []]]]);
  });

  it("refuses markup that is not one root <svg>", () => {
    expect(() => parseSvgDocument("<div></div>")).toThrow("expected one root <svg> element");
    expect(() => parseSvgDocument("<svg><g></svg>")).toThrow("unexpected </svg>");
    expect(() => parseSvgDocument("<svg>")).toThrow("unclosed <svg>");
  });
});

describe("parseSvgMarkup(): nothing in the file can run", () => {
  it("drops <script> elements and everything inside them", () => {
    expect(parseSvgMarkup("<g><script>alert(1)</script><SCRIPT><g/></SCRIPT><path/></g>")).toEqual([
      ["g", {}, [["path", {}, []]]],
    ]);
  });

  it("drops on* event attributes in any case", () => {
    expect(parseSvgMarkup('<svg onload="x()" ONCLICK="y()" fill="red"/>')).toEqual([
      ["svg", { fill: "red" }, []],
    ]);
  });

  it("keeps only same-document #id references in href and xlink:href", () => {
    const tree = parseSvgMarkup(
      '<use href="javascript:x()"/><use xlink:href=" JaVa\tScRiPt:y()"/>' +
        '<use href="data:image/svg+xml,&lt;svg onload=alert(1)&gt;"/><use href="/sprite.svg#a"/>' +
        '<use XLINK:HREF="#ok"/>',
    );
    expect(tree).toEqual([
      ["use", {}, []],
      ["use", {}, []],
      ["use", {}, []],
      ["use", {}, []],
      ["use", { href: "#ok" }, []],
    ]);
  });

  it("drops style attributes and url() values that leave the document", () => {
    const tree = parseSvgMarkup(
      '<rect style="fill:url(https://x.test/a)" fill="url(https://x.test/a#b)" ' +
        'stroke="url(\'#grad\')" filter="url(javascript:x)" mask="url(\\#m)"/>',
    );
    expect(tree).toEqual([["rect", { stroke: "url('#grad')" }, []]]);
  });
});

// ---------------------------------------------------------------------------
// PRD-131 review: the allowlist
// ---------------------------------------------------------------------------

describe("parseSvgMarkup(): only allowlisted elements and attributes", () => {
  it("keeps static drawing elements, normalising prefix and case", () => {
    const tree = parseSvgMarkup(
      '<svg:defs><LINEARGRADIENT id="g"><stop offset="0" stop-color="red"/></LINEARGRADIENT>' +
        '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter></svg:defs>' +
        '<text x="1">Hi<tspan>!</tspan></text><title>Logo</title>',
    );
    expect(tree).toEqual([
      [
        "defs",
        {},
        [
          ["linearGradient", { id: "g" }, [["stop", { offset: "0", "stop-color": "red" }, []]]],
          ["filter", { id: "f" }, [["feGaussianBlur", { stdDeviation: "2" }, []]]],
        ],
      ],
      ["text", { x: "1" }, ["Hi", ["tspan", {}, ["!"]]]],
      ["title", {}, ["Logo"]],
    ]);
  });

  it("drops attributes off the list, keeping aria-* and data-*", () => {
    expect(
      parseSvgMarkup('<path d="M0 0" formaction="x" aria-label="a" data-k="v" xmlns:x="u"/>'),
    ).toEqual([["path", { d: "M0 0", "aria-label": "a", "data-k": "v" }, []]]);
  });

  // Every vector from the review: each element is dropped with its content.
  const VECTORS: Record<string, string> = {
    "foreignObject with an iframe":
      '<foreignObject><iframe src="javascript:alert(1)"></iframe></foreignObject>',
    "a form action and a button formaction":
      '<form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button></form>',
    "object data": '<object data="javascript:alert(1)"></object>',
    "embed src": '<embed src="javascript:alert(1)"/>',
    "a link": '<a href="javascript:alert(1)"><rect/></a>',
    "an image": '<image href="data:image/svg+xml,x"/>',
    "set onclick": '<set attributeName="onclick" to="alert(1)"/>',
    "animate href": '<animate attributeName="href" values="javascript:alert(1)"/>',
    "animateTransform and animateMotion": "<animateTransform/><animateMotion/>",
    "svg:script": "<svg:script>alert(1)</svg:script>",
    "a script with a namespace and odd case": "<X:ScRiPt>alert(1)</X:ScRiPt>",
    "a style element": "<style>@import url(https://x.test/a.css);</style>",
  };
  for (const [name, markup] of Object.entries(VECTORS)) {
    it(`drops ${name} entirely`, () => {
      expect(parseSvgMarkup(`<g>${markup}<path d="M0 0"/></g>`)).toEqual([
        ["g", {}, [["path", { d: "M0 0" }, []]]],
      ]);
    });
  }

  it("Iconify data keeps animation, held to drawing attributes", () => {
    const tree = parseSvgMarkup(
      '<circle r="2"><animate attributeName="r" values="2;4" dur="1s"/>' +
        '<set attributeName="onclick" to="alert(1)"/>' +
        '<animate attributeName="xlink:href" values="javascript:alert(1)"/></circle>',
      { animation: true },
    );
    expect(tree).toEqual([
      [
        "circle",
        { r: "2" },
        [
          ["animate", { attributeName: "r", values: "2;4", dur: "1s" }, []],
          ["set", { to: "alert(1)" }, []],
          ["animate", { values: "javascript:alert(1)" }, []],
        ],
      ],
    ]);
  });
});

describe("parseSvgMarkup(): character references", () => {
  it("an out-of-range or invalid code point is a located parse error", () => {
    for (const reference of ["&#x110000;", "&#0;", "&#xD800;", "&#99999999999;"]) {
      let error: unknown;
      try {
        parseSvgMarkup(`<text>ok ${reference}</text>`);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(`invalid character reference ${reference}`);
      expect((error as { offset: number }).offset).toBe(9);
    }
  });

  it("in an attribute too", () => {
    expect(() => parseSvgMarkup('<path d="&#x110000;"/>')).toThrow(
      "invalid character reference &#x110000;",
    );
  });
});

// ---------------------------------------------------------------------------
// Task 3: ?component imports
// ---------------------------------------------------------------------------

describe("compileIconImports(): ?component", () => {
  let dir: string;
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-svg-component-")));
    writeFileSync(
      join(dir, "logo.svg"),
      '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" class="brand" onload="x()"><script>x()</script><circle r="4"/></svg>\n',
    );
    writeFileSync(join(dir, "sized.svg"), '<svg width="120" height="40"><rect/></svg>');
    writeFileSync(join(dir, "broken.svg"), "<svg><g></svg>");
    writeFileSync(join(dir, "page.tsx"), "");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function tree(code: string): [string, Record<string, string>, unknown[]] {
    return JSON.parse(/__fastIcon\((.*?)\);/.exec(code)?.[1] as string);
  }

  it("inlines the file's root attributes and markup, stripped", () => {
    const code = compileIconImports(
      join(dir, "page.tsx"),
      `import Logo from "./logo.svg?component";\n`,
    ) as string;
    const [tag, attributes, children] = tree(code);
    expect(tag).toBe("svg");
    expect(attributes).toEqual({
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 32 32",
      class: "brand",
      width: "1em",
      height: "1em",
    });
    expect(children).toEqual([["circle", { r: "4" }, []]]);
    expect(code).not.toContain("x()");
  });

  it("keeps the file's own width and height", () => {
    const code = compileIconImports(
      join(dir, "page.tsx"),
      `import Banner from "./sized.svg?component";\n`,
    ) as string;
    expect(tree(code)[1]).toMatchObject({ width: "120", height: "40" });
  });

  it("defaultClass comes before the file's own class", () => {
    const code = compileIconImports(
      join(dir, "page.tsx"),
      `import Logo from "./logo.svg?component";\n`,
      { defaultClass: "icon" },
    ) as string;
    expect(tree(code)[1].class).toBe("icon brand");
  });

  it("a plain .svg import stays a URL", () => {
    expect(compileIconImports(join(dir, "page.tsx"), `import url from "./logo.svg";\n`)).toBeNull();
  });

  it("a missing file names the import", () => {
    expect(() =>
      compileIconImports(join(dir, "page.tsx"), `import Gone from "./gone.svg?component";\n`),
    ).toThrow(/page\.tsx:1:1: import Gone from "\.\/gone\.svg\?component": cannot read/);
  });

  it("a file that is not SVG names the file and the problem", () => {
    expect(() =>
      compileIconImports(join(dir, "page.tsx"), `import Bad from "./broken.svg?component";\n`),
    ).toThrow(/broken\.svg is not an SVG file Fast can inline \(unexpected <\/svg> at 1:9\)/);
  });

  it("an invalid code point names the file, line and column", () => {
    writeFileSync(join(dir, "range.svg"), "<svg>\n  <text>&#x110000;</text>\n</svg>");
    expect(() =>
      compileIconImports(join(dir, "page.tsx"), `import Bad from "./range.svg?component";\n`),
    ).toThrow(
      /range\.svg is not an SVG file Fast can inline \(invalid character reference &#x110000; at 2:9\)/,
    );
  });

  it("compiles through transform() with the JSX that uses it", () => {
    const { code } = transform(
      join(dir, "page.tsx"),
      `import Logo from "./logo.svg?component";\nexport default function P() { return <Logo class="x" />; }\n`,
    );
    expect(code).toContain("__fastIcon(");
    expect(code).not.toContain("?component");
  });
});
