// The generators create-fast scaffolds with, as pure functions over file text and template
// listings, so `fast studio`'s build tools (PRD-154) write exactly what a new app gets.
// Nothing here touches the disk except reading template folders.

import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

import {
  ciWorkflowSource,
  dockerfileSource,
  dockerignoreSource,
  HEALTH_COMMENT,
  HEALTH_PATH,
  releasesDir,
} from "./deploy-files";
import type { Release } from "./releases";

export const TEMPLATES_DIR = join(import.meta.dir, "templates");

export interface NavLink {
  /** The link's `routes` expression, such as `routes.todos.index`: the layout imports `routes`. */
  route: string;
  label: string;
}

export interface GeneratedFile {
  /** App-relative, forward slashes. */
  path: string;
  content: string;
}

/** Every file in a template overlay, app-relative with forward slashes, sorted. */
export function overlayFiles(overlay: string, templatesDir: string = TEMPLATES_DIR): string[] {
  const root = join(templatesDir, overlay);
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

export function navLinks(o: { useDb: boolean; useAuth: boolean }): NavLink[] {
  const links: NavLink[] = [];
  if (o.useDb) links.push({ route: "routes.todos.index", label: "Todos" });
  if (o.useAuth) links.push({ route: "routes.admin.index", label: "Admin" });
  return links;
}

/**
 * Replaces the `{/* fast:nav *\/}` marker line in the layout with a link per
 * chosen feature, styled like the links already there. The marker is removed
 * even when there is nothing to add, so no project ships with it. Null when the
 * layout has no marker.
 */
export function withNavLinks(
  layout: string,
  links: NavLink[],
  o: { useTailwind: boolean },
): string | null {
  const marker = /^( *)\{\/\* fast:nav \*\/\}\n/m;
  const match = marker.exec(layout);
  if (match === null) return null;
  const indent = match[1] ?? "";
  const style = o.useTailwind
    ? "className={navLinkClass}"
    : 'style={{ color: "#38bdf8", textDecoration: "none" }}';
  const markup = links
    .map((l) => `${indent}<a href={${l.route}} ${style}>\n${indent}  ${l.label}\n${indent}</a>\n`)
    .join("");
  return layout.replace(marker, markup);
}

/**
 * PRD-125, PRD-126 and PRD-128: the app's name as the title, in the titleTemplate and as
 * the app block's names in the template's fast.config.ts, which ships "My App".
 */
export function withTitles(config: string, appName: string): string {
  return config
    .replaceAll('"My App"', JSON.stringify(appName))
    .replace('"%s | My App"', JSON.stringify(`%s | ${appName}`));
}

/** True when fast.config.ts already has a top-level `seo` block. */
export function hasSeoBlock(config: string): boolean {
  return /^ {2}seo: /m.test(config);
}

/**
 * PRD-127: the seo block and `server.origin` as placeholders, after the titleTemplate line.
 * Throws when the config has no titleTemplate line to follow.
 */
export function withSeoBlock(config: string, appName: string): string {
  const block = [
    `  server: { origin: "https://example.com" }, // TODO: your site's public URL`,
    "  seo: {",
    `    description: ${JSON.stringify(`TODO: one sentence about ${appName}`)}, // the default meta description`,
    `    image: "/og.png", // default social preview, in public/`,
    "  },",
  ].join("\n");
  const anchor = /^ {2}titleTemplate: .*\n/m;
  const match = anchor.exec(config);
  if (match === null) throw new Error("fast.config.ts has no titleTemplate line to follow");
  const at = match.index + match[0].length;
  return `${config.slice(0, at)}${block}\n${config.slice(at)}`;
}

/** The static file the SEO option removes, so the generated robots.txt (naming the sitemap) is served. */
export const SEO_REMOVES = "public/robots.txt";

/** True when fast.config.ts already sets `server.health`. */
export function hasHealth(config: string): boolean {
  return /\bhealth: /.test(config);
}

/**
 * Adds server.health, into the server block the SEO option wrote when there is one. A null
 * config (no fast.config.ts yet) gives a new file holding only that.
 */
export function withHealth(config: string | null): string {
  const health = `health: ${JSON.stringify(HEALTH_PATH)},`;
  if (config === null) {
    return [
      'import { defineConfig } from "@fast/core/config";',
      "",
      "export default defineConfig({",
      `  ${HEALTH_COMMENT}`,
      `  server: { ${health.slice(0, -1)} },`,
      "});",
      "",
    ].join("\n");
  }
  const seoServer = /^ {2}server: \{ (origin: .*) \},( \/\/ .*)?\n/m;
  const seo = seoServer.exec(config);
  if (seo !== null) {
    const block = [
      "  server: {",
      `    ${seo[1]},${seo[2] ?? ""}`,
      `    ${HEALTH_COMMENT}`,
      `    ${health}`,
      "  },",
      "",
    ].join("\n");
    return config.replace(seoServer, block);
  }
  const block = `  ${HEALTH_COMMENT}\n  server: { ${health.slice(0, -1)} },\n`;
  const anchor = /^ {2}titleTemplate: .*\n/m.exec(config);
  const at = anchor === null ? config.lastIndexOf("});") : anchor.index + anchor[0].length;
  return `${config.slice(0, at)}${block}${config.slice(at)}`;
}

/** PRD-130: the Dockerfile, .dockerignore and CI workflow. */
export function deployFiles(o: {
  name: string;
  useDb: boolean;
  release: Release | null;
  bunVersion?: string;
}): GeneratedFile[] {
  const bunVersion = o.bunVersion ?? Bun.version;
  const releases = releasesDir(o.release);
  return [
    {
      path: "Dockerfile",
      content: dockerfileSource({
        name: o.name,
        bunVersion,
        useDb: o.useDb,
        releasesDir: releases,
      }),
    },
    { path: ".dockerignore", content: dockerignoreSource() },
    {
      path: ".github/workflows/ci.yml",
      content: ciWorkflowSource({ bunVersion, releasesDir: releases }),
    },
  ];
}
