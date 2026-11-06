import { describe, expect, it } from "bun:test";

import { layoutRegistrations } from "../src/layout-imports";

// PRD-110 layout registrations, and PRD-125: the layouts' title exports ride along
// so client navigation can resolve the title.

describe("layoutRegistrations(): layouts and their title exports", () => {
  const exportsOf = (file: string): readonly string[] =>
    ({
      "a/_layout.tsx": ["default", "titleTemplate"],
      "a/b/_layout.tsx": ["default", "title", "titleTemplate", "helper"],
      "c/_layout.tsx": ["default"],
    })[file] ?? [];

  it("imports each layout once and names only the title exports it has", () => {
    const { imports } = layoutRegistrations(
      [["a/_layout.tsx", "a/b/_layout.tsx"], ["a/_layout.tsx"], ["c/_layout.tsx"]],
      (file) => `/${file}`,
      exportsOf,
    );
    expect(imports).toEqual([
      'import Layout0, { titleTemplate as Layout0TitleTemplate } from "/a/_layout.tsx";',
      "const Layout0Titles = { titleTemplate: Layout0TitleTemplate };",
      'import Layout1, { title as Layout1Title, titleTemplate as Layout1TitleTemplate } from "/a/b/_layout.tsx";',
      "const Layout1Titles = { title: Layout1Title, titleTemplate: Layout1TitleTemplate };",
      'import Layout2 from "/c/_layout.tsx";',
    ]);
  });

  it("adds layoutTitles to a chain only when one of its layouts has a title export", () => {
    const { fields } = layoutRegistrations(
      [["a/_layout.tsx", "c/_layout.tsx"], ["c/_layout.tsx"], []],
      (file) => file,
      exportsOf,
    );
    expect(fields).toEqual([
      ", layouts: [Layout0, Layout1], layoutTitles: [Layout0Titles, {}]",
      ", layouts: [Layout1]",
      "",
    ]);
  });

  it("without an exports lookup: the PRD-110 output, unchanged", () => {
    expect(layoutRegistrations([["x/_layout.tsx"]], (file) => file)).toEqual({
      imports: ['import Layout0 from "x/_layout.tsx";'],
      fields: [", layouts: [Layout0]"],
    });
  });
});

// PRD-127: with a seo block the layouts' description and image ride along too.
describe("layoutRegistrations(): seo exports", () => {
  const exportsOf = (file: string): readonly string[] =>
    ({
      "a/_layout.tsx": ["default", "description", "image"],
      "b/_layout.tsx": ["default", "title", "description"],
    })[file] ?? [];

  it("with seo: names the layout's description and image", () => {
    const { imports, fields } = layoutRegistrations(
      [["a/_layout.tsx", "b/_layout.tsx"]],
      (file) => file,
      exportsOf,
      { seo: true },
    );
    expect(imports).toEqual([
      'import Layout0, { description as Layout0Description, image as Layout0Image } from "a/_layout.tsx";',
      "const Layout0Titles = { description: Layout0Description, image: Layout0Image };",
      'import Layout1, { title as Layout1Title, description as Layout1Description } from "b/_layout.tsx";',
      "const Layout1Titles = { title: Layout1Title, description: Layout1Description };",
    ]);
    expect(fields).toEqual([
      ", layouts: [Layout0, Layout1], layoutTitles: [Layout0Titles, Layout1Titles]",
    ]);
  });

  it("without seo: description and image are not imported", () => {
    const { imports } = layoutRegistrations([["a/_layout.tsx"]], (file) => file, exportsOf);
    expect(imports).toEqual(['import Layout0 from "a/_layout.tsx";']);
  });
});
