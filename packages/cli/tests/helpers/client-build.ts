// Where `fast build` put the client entry and each page's chunk: content-hashed names
// (PRD-69), read from the client manifest the build writes.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ClientManifest } from "../../src/build";

/** The URL of a built client entry, as a page's boot script names it. */
export const CLIENT_ENTRY_URL = /\/\.fast\/dist\/client-entry-[a-z0-9]{8}\.js/;

export function clientManifest(app: string): ClientManifest {
  return JSON.parse(readFileSync(join(app, ".fast", "dist", "client.json"), "utf8"));
}

/** The built client entry's file, or null when the build wrote none. */
export function builtEntryFile(app: string): string | null {
  const file = join(app, ".fast", "dist", "client", clientManifest(app).entry);
  return existsSync(file) ? file : null;
}

/** The chunk built for a page or layout, by its path in the app; null when there is none. */
export function builtModuleFile(app: string, source: string): string | null {
  const url = clientManifest(app).modules[source];
  if (url === undefined) return null;
  const file = join(app, ".fast", "dist", "client", url);
  return existsSync(file) ? file : null;
}
