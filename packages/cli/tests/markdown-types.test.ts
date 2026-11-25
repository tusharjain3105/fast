import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-164 task 1: assets.d.ts types a .md import as its compiled module: a
// component taking `components`, `meta` and `headings`.

const DIR = fixtureDir("markdown-types");
const ASSETS = join(import.meta.dir, "..", "..", "core", "src", "assets.d.ts");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

function check(page: string): { exitCode: number; output: string } {
  writeFixture(DIR, {
    "routes/index.tsx": page,
    "routes/post.md": "# Post\n",
    "client/assets.d.ts": `/// <reference path=${JSON.stringify(ASSETS)} />\n`,
  });
  return typecheck(DIR);
}

// ---------------------------------------------------------------------------
// Task 1: the *.md module type
// ---------------------------------------------------------------------------

describe("assets.d.ts: *.md imports in tsc", () => {
  it("a .md import is a component with meta and headings", () => {
    const result = check(`import type { MarkdownHeading } from "@fast/core";
import Post, { headings, meta } from "./post.md";

function Link(props: { href?: string; children?: unknown }) {
  return <a href={props.href} class="external">{props.children}</a>;
}

export const title = typeof meta.title === "string" ? meta.title : "Post";
const toc: MarkdownHeading[] = headings;
const depths: number[] = headings.map((heading) => heading.depth);

export default function Page() {
  return (
    <article>
      <nav>{toc.map((heading) => <a href={\`#\${heading.id}\`}>{heading.text}</a>)}</nav>
      <p>{depths.length}</p>
      <Post />
      <Post components={{ a: Link, pre: (props) => <div class="code">{props.children}</div> }} />
    </article>
  );
}
`);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("meta values are unknown until narrowed, and an override must be a component", () => {
    const result = check(`import Post, { meta } from "./post.md";

export const title: string = meta.title;

export default function Page() {
  return <Post components={{ a: "not a component" }} />;
}
`);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("index.tsx(3,14)");
    expect(result.output).toContain("index.tsx(6,30)");
  }, 60_000);
});
