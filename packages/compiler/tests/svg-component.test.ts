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

  it("drops javascript: links, however they are spelt", () => {
    const tree = parseSvgMarkup(
      '<a href="javascript:x()"/><a xlink:href=" JaVa\tScRiPt:y()"/><a href="/ok"/>',
    );
    expect(tree).toEqual([
      ["a", {}, []],
      ["a", {}, []],
      ["a", { href: "/ok" }, []],
    ]);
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
    ).toThrow(/broken\.svg is not an SVG file Fast can inline \(unexpected <\/svg>\)/);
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
