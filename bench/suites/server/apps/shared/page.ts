// What every server app serves, so the conformance test and the apps read one source.
// Imported with its .ts extension: Express also runs on Node, which strips types but
// does not rewrite specifiers.

import { join } from "node:path";

export const PLAINTEXT = "Hello, World!";

/**
 * PRD-106's static files: the Fast app's public/ folder, which every other app
 * serves from the same place with its own static file handling.
 */
// Not `new URL(path, import.meta.url)`: Next's Turbopack resolves that as an asset at build
// time, and leaves import.meta.dirname undefined. The Next app serves its own public/.
export const PUBLIC_DIR = `${join(import.meta.dirname ?? ".", "..", "fast", "public")}/`;
export const STATIC_TEXT_PATH = "/robots.txt";
export const STATIC_IMAGE_PATH = "/hero.png";
export const JSON_BODY = { message: "Hello, World!" };

export function userBody(id: string): { id: string; name: string } {
  return { id, name: `User ${id}` };
}

/** POST /echo sends this and expects it back, parsed and re-serialized. */
export const ECHO_BODY = { id: 42, name: "Ada", tags: ["a", "b"], active: true };

export interface Item {
  id: number;
  name: string;
}

// `&` and `<` make every framework escape; no quotes, which some escape and Fast does not.
export const SSR_ITEMS: Item[] = Array.from({ length: 100 }, (_, index) => ({
  id: index,
  name: `Item ${index} & <more>`,
}));

// The document `fast start` wraps a page in (packages/cli, the production shell),
// byte for byte. The other apps write the same document so every body is identical;
// each renders the list itself with its own HTML renderer.
export const SHELL_HEAD = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Fast App</title>
    
    <style>
      a.active { color: #fbbf24 !important; }
    </style>
    
    
</head>
<body style="margin:0">
    <div id="root" data-fast-hydrate><!--outlet-0-start-->`;

// Fast's chunk names carry an 8-character content hash (PRD-69); zeros here keep every app's
// page the same length as Fast's, and the conformance test reads Fast's hashes as zeros.
export const SHELL_TAIL = `<!--outlet-0-end--><script id="fast-state" type="application/json">{}</script></div>
    <link rel="modulepreload" href="/routes/ssr-00000000.js"><script type="module" src="/.fast/dist/client-entry-00000000.js"></script>
    
    
    
</body>
</html>`;

// With a root _middleware.ts, `fast start` tells the client in the page state which paths
// a middleware covers, so its client navigation asks the server first. The batteries apps
// write the same document.
export const BATTERIES_SHELL_TAIL = SHELL_TAIL.replace(
  `type="application/json">{}</script>`,
  `type="application/json">{"__fastMiddlewarePrefixes":[""]}</script>`,
);

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** The rendered list: what a full-stack framework's /ssr must contain, inside its own shell. */
export function expectedSsrMarkup(): string {
  const items = SSR_ITEMS.map(
    (item) => `<li data-id="${item.id}">${escapeText(item.name)}</li>`,
  ).join("");
  return `<main><h1>Items</h1><ul>${items}</ul></main>`;
}

/** The /ssr body every app must return; the conformance test compares against it. */
export function expectedSsrBody(tail: string = SHELL_TAIL): string {
  return `${SHELL_HEAD}${expectedSsrMarkup()}${tail}`;
}
