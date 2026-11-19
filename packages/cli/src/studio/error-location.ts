// Where a server error was thrown, for the mini studio's error card (PRD-85 FR3): the first
// stack frame in the app's own code, as a project-relative `file:line`. Dev only: the dev
// server records it on the request's trace.

import { isAbsolute, relative } from "node:path";

// "    at fn (/abs/path/file.ts:12:5)" or "    at /abs/path/file.ts:12:5", the file maybe
// carrying the dev server's "?update=" query.
const FRAME = /\(?((?:\/|[A-Za-z]:\\)[^():\s]+?)(?:\?[^:\s)]*)?:(\d+):\d+\)?\s*$/;

export function errorLocation(error: unknown, root: string): string | null {
  if (!(error instanceof Error) || typeof error.stack !== "string") return null;
  for (const line of error.stack.split("\n").slice(1)) {
    const match = FRAME.exec(line.trim());
    if (match === null) continue;
    const file = match[1] as string;
    const rel = relative(root, file);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    if (rel.split(/[\\/]/).includes("node_modules")) continue;
    return `${rel.split("\\").join("/")}:${match[2]}`;
  }
  return null;
}
