// Speed's Apply (PRD-82 task 5): write a suggested render mode into a page.
//
// One line, after the imports, shown as a diff before it is written. Only page
// files under the routes directory are ever edited, and only on the developer's confirm.

import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize, relative, sep } from "node:path";

export type DiffLine = { kind: "context" | "add"; text: string };

export interface RenderModeEdit {
  source: string;
  /** 1-based line of the new export. */
  line: number;
  diff: DiffLine[];
}

// An import statement, single- or multi-line, up to its closing specifier.
const IMPORT = /^import\b[\s\S]*?["'][^"'\n]+["'];?[ \t]*$/gm;

export function renderModeEdit(source: string, mode: string): RenderModeEdit {
  if (/^\s*export\s+const\s+renderMode\b/m.test(source)) {
    throw new Error("This page already exports renderMode; change it by hand.");
  }
  const lines = source.split("\n");
  const exportLine = `export const renderMode = "${mode}";`;

  let insertAt = 0;
  let blankBefore = false;
  const imports = [...source.matchAll(IMPORT)];
  const last = imports.at(-1);
  if (last !== undefined) {
    insertAt = source.slice(0, (last.index ?? 0) + last[0].length).split("\n").length;
    blankBefore = true;
  } else {
    // Keep a leading comment on top: it usually describes the file.
    while (insertAt < lines.length && /^\s*\/\//.test(lines[insertAt] ?? "")) insertAt += 1;
  }

  // One blank line after the import block becomes the blank before the export.
  const after = lines.slice(insertAt);
  if (blankBefore && after[0] === "") after.shift();
  const added = [...(blankBefore ? [""] : []), exportLine, ""];
  const next = [...lines.slice(0, insertAt), ...added, ...after];

  const contextBefore = lines.slice(Math.max(0, insertAt - 2), insertAt);
  const diff: DiffLine[] = [
    ...contextBefore.map((text): DiffLine => ({ kind: "context", text })),
    ...added.slice(0, -1).map((text): DiffLine => ({ kind: "add", text })),
    ...next
      .slice(insertAt + added.length - 1, insertAt + added.length + 1)
      .map((text): DiffLine => ({ kind: "context", text })),
  ];
  return {
    source: next.join("\n"),
    line: insertAt + (blankBefore ? 2 : 1),
    diff,
  };
}

function pageFile(projectPath: string, routesName: string, file: string): string {
  const full = normalize(join(projectPath, file));
  const rel = relative(join(projectPath, routesName), full);
  if (rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new Error(`Apply only edits pages under ${routesName}/.`);
  }
  return full;
}

/** `routesName` is the project-relative routes directory: "routes" unless routesDir says otherwise. */
export function previewRenderMode(
  projectPath: string,
  file: string,
  mode: string,
  routesName = "routes",
): RenderModeEdit {
  return renderModeEdit(readFileSync(pageFile(projectPath, routesName, file), "utf8"), mode);
}

export function applyRenderMode(
  projectPath: string,
  file: string,
  mode: string,
  routesName = "routes",
): RenderModeEdit {
  const path = pageFile(projectPath, routesName, file);
  const edit = renderModeEdit(readFileSync(path, "utf8"), mode);
  writeFileSync(path, edit.source);
  return edit;
}
