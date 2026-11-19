// The dev server's most recent error, found in its output, with the app file and line it points
// at. Bun prints a code frame before the message and the stack after it, so the file is looked
// for on both sides of the message line.

import { isAbsolute, relative, sep } from "node:path";

export interface OutputLine {
  text: string;
  at: number;
}

export interface DevError {
  message: string;
  /** App-relative; null when no frame points into the app. */
  file: string | null;
  line: number | null;
  column: number | null;
  at: number;
  /** The lines around the message, as printed. */
  excerpt: string[];
}

const ERROR_LINE =
  /(^|\s|\[)error\b|[✗✖]|\b(Error|TypeError|ReferenceError|SyntaxError|RangeError|ENOENT|EADDRINUSE)\b|\bthrew\b|\bfailed\b/i;
const FILE_REF = /((?:\/|[A-Za-z]:\\)[^\s:()'"]+\.(?:tsx|ts|jsx|js|mjs|css)):(\d+)(?::(\d+))?/g;
const WINDOW = 6;

function appFile(path: string, root: string): string | null {
  const rel = relative(root, path);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  const parts = rel.split(sep);
  if (parts.includes("node_modules")) return null;
  return parts.join("/");
}

export function findLastError(lines: readonly OutputLine[], root: string): DevError | null {
  let index = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (ERROR_LINE.test(lines[i]?.text ?? "")) {
      index = i;
      break;
    }
  }
  if (index === -1) return null;
  const hit = lines[index] as OutputLine;
  const from = Math.max(0, index - WINDOW);
  const excerpt = lines.slice(from, Math.min(lines.length, index + WINDOW + 1));
  // The message line first, then what follows it (the stack), then the frame above it.
  const order = [...excerpt.slice(index - from), ...excerpt.slice(0, index - from).reverse()];
  for (const line of order) {
    for (const match of line.text.matchAll(FILE_REF)) {
      const file = appFile(match[1] as string, root);
      if (file === null) continue;
      return {
        message: hit.text.trim(),
        file,
        line: Number(match[2]),
        column: match[3] === undefined ? null : Number(match[3]),
        at: hit.at,
        excerpt: excerpt.map((entry) => entry.text),
      };
    }
  }
  return {
    message: hit.text.trim(),
    file: null,
    line: null,
    column: null,
    at: hit.at,
    excerpt: excerpt.map((entry) => entry.text),
  };
}
