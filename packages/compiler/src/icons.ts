// PRD-131: `~icons/<set>/<name>` and `import { Name } from "~icons/<set>"`.
//
// Each import is replaced, in place, by a component built from the icon's data:
// `const Home = __fastIcon([...svg tree])`. The data comes from an installed
// Iconify set, so only the icons a module imports reach its output, and no icon
// library or module resolution is involved at runtime or in any bundler.

import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import MagicString from "magic-string";
import { parseSync } from "oxc-parser";

import {
  parseSvgDocument,
  parseSvgMarkup,
  type SvgChild,
  type SvgNode,
  svgErrorLocation,
} from "./svg";

export const ICON_PREFIX = "~icons/";
const HELPER = "__fastIcon";
const SVG_NS = "http://www.w3.org/2000/svg";

/** `icons` in fast.config.ts, as the compiler uses it. */
export interface IconCompileOptions {
  /** Multiplies the default `1em` size. Default: 1. */
  scale?: number;
  /** A class every icon carries before the caller's. Default: none. */
  defaultClass?: string;
}

type IconifyIcon = {
  body: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  rotate?: number;
  hFlip?: boolean;
  vFlip?: boolean;
};

type IconifyAlias = Omit<IconifyIcon, "body"> & { parent: string };

/** One Iconify set as installed in node_modules. */
export interface IconSet {
  prefix: string;
  /** The package it was read from: `@iconify-json/<set>` or `@iconify/json`. */
  source: string;
  icons: Record<string, IconifyIcon>;
  aliases: Record<string, IconifyAlias>;
  width: number;
  height: number;
  left: number;
  top: number;
}

/** An icon with aliases followed and transformations applied to its body. */
export interface ResolvedIcon {
  body: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

// Parsed sets by file path, dropped when the file changes (a `bun add` mid-dev).
const setCache = new Map<string, { mtimeMs: number; set: IconSet }>();

function readSetFile(file: string, source: string): IconSet {
  const mtimeMs = statSync(file).mtimeMs;
  const cached = setCache.get(file);
  if (cached !== undefined && Object.is(cached.mtimeMs, mtimeMs)) return cached.set;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<IconSet> & { prefix: string };
  const set: IconSet = {
    prefix: raw.prefix,
    source,
    icons: raw.icons ?? {},
    aliases: raw.aliases ?? {},
    width: raw.width ?? 16,
    height: raw.height ?? 16,
    left: raw.left ?? 0,
    top: raw.top ?? 0,
  };
  setCache.set(file, { mtimeMs, set });
  return set;
}

function resolveFrom(fromDir: string, request: string): string | null {
  try {
    return createRequire(join(fromDir, "noop.js")).resolve(request);
  } catch {
    return null;
  }
}

/** The command that installs a set, for error messages. */
export function installCommand(set: string): string {
  return `bun add -d @iconify-json/${set}`;
}

/**
 * Finds a set from `fromDir` the way an import would: the per-set package
 * first, then the full `@iconify/json`. Null when neither has it.
 */
export function loadIconSet(prefix: string, fromDir: string): IconSet | null {
  if (!/^[a-z0-9-]+$/.test(prefix)) return null;
  const own = resolveFrom(fromDir, `@iconify-json/${prefix}/icons.json`);
  if (own !== null) return readSetFile(own, `@iconify-json/${prefix}`);
  const full = resolveFrom(fromDir, `@iconify/json/json/${prefix}.json`);
  return full === null ? null : readSetFile(full, "@iconify/json");
}

// Iconify's own rules: an alias's flips toggle its parent's, rotations add up,
// and any other field replaces the parent's.
function mergeTransforms(child: Partial<IconifyIcon>, parent: IconifyIcon): IconifyIcon {
  const merged: IconifyIcon = { ...parent, ...child, body: parent.body };
  if (child.hFlip !== undefined) merged.hFlip = (parent.hFlip ?? false) !== child.hFlip;
  if (child.vFlip !== undefined) merged.vFlip = (parent.vFlip ?? false) !== child.vFlip;
  if (child.rotate !== undefined) merged.rotate = ((parent.rotate ?? 0) + child.rotate) % 4;
  return merged;
}

function lookup(set: IconSet, name: string, depth: number): IconifyIcon | undefined {
  const icon = set.icons[name];
  if (icon !== undefined) return icon;
  const alias = set.aliases[name];
  // Iconify caps alias chains; a cycle in a broken set must not hang the build.
  if (alias === undefined || depth > 8) return undefined;
  const parent = lookup(set, alias.parent, depth + 1);
  if (parent === undefined) return undefined;
  const { parent: _parent, ...fields } = alias;
  return mergeTransforms(fields, parent);
}

/** Follows aliases and bakes flips and rotations into the body, as Iconify does. */
export function resolveIcon(set: IconSet, name: string): ResolvedIcon | undefined {
  const icon = lookup(set, name, 0);
  if (icon === undefined) return undefined;
  const box = {
    left: icon.left ?? set.left,
    top: icon.top ?? set.top,
    width: icon.width ?? set.width,
    height: icon.height ?? set.height,
  };
  let rotation = icon.rotate ?? 0;
  const transforms: string[] = [];
  if (icon.hFlip === true) {
    if (icon.vFlip === true) rotation += 2;
    else {
      transforms.push(`translate(${box.width + box.left} ${0 - box.top})`, "scale(-1 1)");
      box.top = 0;
      box.left = 0;
    }
  } else if (icon.vFlip === true) {
    transforms.push(`translate(${0 - box.left} ${box.height + box.top})`, "scale(1 -1)");
    box.top = 0;
    box.left = 0;
  }
  rotation = ((rotation % 4) + 4) % 4;
  if (rotation === 1) {
    const center = box.height / 2 + box.top;
    transforms.unshift(`rotate(90 ${center} ${center})`);
  } else if (rotation === 2) {
    transforms.unshift(`rotate(180 ${box.width / 2 + box.left} ${box.height / 2 + box.top})`);
  } else if (rotation === 3) {
    const center = box.width / 2 + box.left;
    transforms.unshift(`rotate(-90 ${center} ${center})`);
  }
  if (rotation % 2 === 1) {
    [box.left, box.top] = [box.top, box.left];
    [box.width, box.height] = [box.height, box.width];
  }
  const body =
    transforms.length === 0 ? icon.body : `<g transform="${transforms.join(" ")}">${icon.body}</g>`;
  return { body, ...box };
}

/** `arrow-right` → `ArrowRight`, the named-import form of an icon. */
export function iconComponentName(name: string): string {
  return name
    .split(/[-_]/)
    .filter((part) => part !== "")
    .map((part) => `${(part[0] as string).toUpperCase()}${part.slice(1)}`)
    .join("");
}

/**
 * Every importable name in a set, PascalCase to icon name. Icons come before
 * aliases, so where two names meet (`arrow-down-0-1`, `arrow-down-01`) the
 * icon keeps the name.
 */
export function listIconNames(set: IconSet): Map<string, string> {
  const names = new Map<string, string>();
  for (const name of [...Object.keys(set.icons), ...Object.keys(set.aliases)]) {
    const component = iconComponentName(name);
    if (/^[A-Za-z_$][\w$]*$/.test(component) && !names.has(component)) names.set(component, name);
  }
  return names;
}

function formatEm(value: number): string {
  return `${Number(value.toFixed(4))}em`;
}

/** The `<svg>` root for an icon, with the size and class the options ask for. */
export function iconTree(icon: ResolvedIcon, options: IconCompileOptions = {}): SvgNode {
  const scale = options.scale ?? 1;
  // The shorter side is `scale` em, as Iconify sizes non-square icons.
  const ratio = icon.width / icon.height;
  const attributes: Record<string, string> = {
    xmlns: SVG_NS,
    width: formatEm(ratio >= 1 ? scale * ratio : scale),
    height: formatEm(ratio >= 1 ? scale : scale / ratio),
    viewBox: `${icon.left} ${icon.top} ${icon.width} ${icon.height}`,
  };
  if (options.defaultClass !== undefined && options.defaultClass !== "") {
    attributes.class = options.defaultClass;
  }
  return ["svg", attributes, parseSvgMarkup(icon.body, { animation: true })];
}

/** A `?component` file's root: its own attributes, sized like an icon when it has no size. */
export function svgFileTree(markup: string, options: IconCompileOptions = {}): SvgNode {
  const [, own, children] = parseSvgDocument(markup);
  const scale = options.scale ?? 1;
  const attributes: Record<string, string> = { xmlns: SVG_NS, ...own };
  attributes.width ??= formatEm(scale);
  attributes.height ??= formatEm(scale);
  if (options.defaultClass !== undefined && options.defaultClass !== "") {
    attributes.class =
      attributes.class === undefined
        ? options.defaultClass
        : `${options.defaultClass} ${attributes.class}`;
  }
  return ["svg", attributes, children];
}

// The parser's reason and where in the markup, for a located compile error.
function describeParseError(markup: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const offset = (error as { offset?: unknown }).offset;
  return typeof offset === "number" ? `${message} at ${svgErrorLocation(markup, offset)}` : message;
}

function lineAndColumn(source: string, offset: number): string {
  const before = source.slice(0, offset);
  return `${before.split("\n").length}:${offset - before.lastIndexOf("\n")}`;
}

function iconCall(local: string, tree: SvgChild): string {
  return `const ${local} = /* @__PURE__ */ ${HELPER}(${JSON.stringify(tree)});`;
}

// A close name for a misspelt icon: another case, then the shortest name it starts,
// then one edit or swap away.
function suggestion(wanted: string, names: Iterable<string>): string {
  const lower = wanted.toLowerCase();
  const all = [...names];
  const found =
    all.find((name) => name.toLowerCase() === lower) ??
    all
      .filter((name) => lower.length >= 3 && name.toLowerCase().startsWith(lower))
      .sort((a, b) => a.length - b.length)[0] ??
    all.find((name) => withinOneEdit(name.toLowerCase(), lower));
  return found === undefined ? "" : ` Did you mean ${found}?`;
}

function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  if (restA.slice(1) === restB.slice(1)) return true;
  if (restA.slice(2) === restB.slice(2) && restA[0] === restB[1] && restA[1] === restB[0])
    return true;
  return restA === restB.slice(1) || restA.slice(1) === restB;
}

type ImportSpecifierNode = {
  type: string;
  local: { name: string };
  imported?: { type: string; name?: string; value?: string };
  importKind?: string;
};

type ImportNode = {
  type: string;
  start: number;
  end: number;
  importKind?: string;
  source: { value: string };
  specifiers: ImportSpecifierNode[];
};

function langOf(filename: string): "ts" | "tsx" | "js" | "jsx" {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js") || filename.endsWith(".mjs")) return "js";
  return "ts";
}

/** True when a module may need compileIconImports: a cheap test before parsing. */
export function hasIconImports(source: string): boolean {
  return source.includes(ICON_PREFIX) || source.includes(".svg?component");
}

/**
 * Replaces every `~icons/` and `.svg?component` import with the components they
 * name, keeping each line where it was. Null when the module has none. Throws a
 * located error for a set that is not installed, an icon the set lacks, or an
 * SVG file that cannot be read.
 */
export function compileIconImports(
  filename: string,
  source: string,
  options: IconCompileOptions = {},
): string | null {
  if (!hasIconImports(source)) return null;
  const { program, errors } = parseSync(filename, source, { lang: langOf(filename) });
  // A file that does not parse is left for the compiler's own parse error.
  if (errors.length > 0) return null;

  const s = new MagicString(source);
  let changed = false;
  const fromDir = dirname(filename);

  for (const statement of program.body as unknown as ImportNode[]) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    const specifier = statement.source.value;
    const isIcon = specifier.startsWith(ICON_PREFIX);
    const isSvgFile = specifier.endsWith(".svg?component");
    if (!isIcon && !isSvgFile) continue;

    const statementText = source.slice(statement.start, statement.end);
    const shownStatement = statementText.replace(/;\s*$/, "");
    const where = `${filename}:${lineAndColumn(source, statement.start)}`;
    const failure = (reason: string): Error =>
      new Error(`[Fast compiler] ${where}: ${shownStatement}: ${reason}`);

    const declarations: string[] = [];
    if (isSvgFile) {
      const file = join(fromDir, specifier.slice(0, -"?component".length));
      let markup: string;
      try {
        markup = readFileSync(file, "utf8");
      } catch {
        throw failure(`cannot read ${file}`);
      }
      let tree: SvgNode;
      try {
        tree = svgFileTree(markup, options);
      } catch (error) {
        throw failure(
          `${file} is not an SVG file Fast can inline (${describeParseError(markup, error)})`,
        );
      }
      for (const spec of statement.specifiers) {
        if (spec.type !== "ImportDefaultSpecifier")
          throw failure("import the SVG as its default export");
        declarations.push(iconCall(spec.local.name, tree));
      }
    } else {
      const path = specifier.slice(ICON_PREFIX.length).split("/");
      const prefix = path[0] ?? "";
      const set = loadIconSet(prefix, fromDir);
      if (set === null) {
        throw failure(`the icon set "${prefix}" is not installed. Run: ${installCommand(prefix)}`);
      }
      const iconSet = set;
      const emit = (local: string, name: string): void => {
        const icon = resolveIcon(iconSet, name);
        if (icon === undefined) {
          const names = Object.keys(iconSet.icons).concat(Object.keys(iconSet.aliases));
          throw failure(
            `the ${prefix} set has no icon "${name}" (from "${iconSet.source}").${suggestion(name, names)}`,
          );
        }
        let tree: SvgNode;
        try {
          tree = iconTree(icon, options);
        } catch (error) {
          throw failure(
            `the data of "${name}" in "${iconSet.source}" is not valid SVG (${describeParseError(icon.body, error)})`,
          );
        }
        declarations.push(iconCall(local, tree));
      };

      if (path.length === 2) {
        for (const spec of statement.specifiers) {
          const imported = spec.imported?.name ?? spec.imported?.value;
          if (spec.type !== "ImportDefaultSpecifier" && imported !== "default") {
            throw failure("an icon path has one export, its default: import Name from it");
          }
          emit(spec.local.name, path[1] as string);
        }
      } else if (path.length === 1) {
        const names = listIconNames(iconSet);
        for (const spec of statement.specifiers) {
          if (spec.type !== "ImportSpecifier") {
            const example = names.keys().next().value ?? "Icon";
            throw failure(
              `import named icons: import { ${example} } from "${ICON_PREFIX}${prefix}"`,
            );
          }
          if (spec.importKind === "type") continue;
          const imported = spec.imported?.name ?? spec.imported?.value ?? "";
          const name = names.get(imported);
          if (name === undefined) {
            throw failure(
              `the ${prefix} set has no icon named ${imported} (from "${iconSet.source}").${suggestion(imported, names.keys())}`,
            );
          }
          emit(spec.local.name, name);
        }
      } else {
        throw failure(`expected "${ICON_PREFIX}<set>/<icon>" or "${ICON_PREFIX}<set>"`);
      }
    }

    const newlines = "\n".repeat(statementText.split("\n").length - 1);
    const helperImport = changed ? "" : `import { _icon as ${HELPER} } from "@fast/core"; `;
    s.overwrite(
      statement.start,
      statement.end,
      `${helperImport}${declarations.join(" ")}${newlines}`,
    );
    changed = true;
  }

  return changed ? s.toString() : source;
}
