// What read_config may show Claude. Fails closed: a key that names a secret by any of its words
// hides its whole value (objects and arrays included), and a string carrying credentials in a URL
// is hidden whatever key holds it. Only an exact lifetime or count word at the end of a key
// (tokenTtl, keyLength) is let through.

import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const REDACTED = "[redacted]";

const SECRET_WORDS = new Set([
  "secret",
  "secrets",
  "password",
  "passwords",
  "passwd",
  "passphrase",
  "pass",
  "pwd",
  "token",
  "tokens",
  "key",
  "keys",
  "apikey",
  "apikeys",
  "salt",
  "credential",
  "credentials",
  "auth",
  "authorization",
  "bearer",
  "jwt",
  "cert",
  "certs",
  "certificate",
  "dsn",
  "private",
  "signature",
  "signing",
  "session",
  "cookie",
]);

// The last word of a key that makes it a measure of a secret rather than the secret.
const MEASURE_WORDS = new Set(["ttl", "age", "length", "count", "expires", "max", "min"]);

// scheme://user:pass@ or scheme://token@ anywhere in the string.
const URL_CREDENTIALS = /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/i;

/** A key's words, lowercased: camelCase, snake_case, kebab-case and SCREAMING_CASE alike. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

function isSecretKey(key: string): boolean {
  const parts = words(key);
  if (!parts.some((word) => SECRET_WORDS.has(word))) return false;
  const last = parts.at(-1) ?? "";
  return !MEASURE_WORDS.has(last);
}

/** The value with secrets masked, and the dotted path of each value masked. */
export function redactSecrets(value: unknown): { value: unknown; redacted: string[] } {
  const redacted: string[] = [];
  function walk(node: unknown, path: string[]): unknown {
    if (typeof node === "string") {
      if (!URL_CREDENTIALS.test(node)) return node;
      redacted.push(path.join("."));
      return REDACTED;
    }
    if (Array.isArray(node)) return node.map((item, i) => walk(item, [...path, String(i)]));
    if (node === null || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(node)) {
      const masked = isSecretKey(key) && item !== null && item !== undefined;
      if (masked && typeof item !== "boolean") {
        out[key] = REDACTED;
        redacted.push([...path, key].join("."));
        continue;
      }
      out[key] = walk(item, [...path, key]);
    }
    return out;
  }
  return { value: walk(value, []), redacted };
}

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: sandboxed commands read the app's .env (Bun loads it into each one), so
// a test or a build can print a value. Claude sees it; Studio's UI and saved threads do not.
// ---------------------------------------------------------------------------

/** Shorter values (`1`, `true`, `3000`) are too common to hide without hiding everything else. */
const MIN_SECRET_LENGTH = 8;
const ENV_FILE = /^\.env(\..+)?$/;
// Committed placeholders, which the checkpoint keeps too.
const ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template"]);
const NOT_THE_APPS = new Set(["node_modules", ".git", ".fast", "dist"]);
const MAX_DEPTH = 8;
const ENV_LINE = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*(.*)$/;

function envValue(raw: string): string {
  const quote = raw[0];
  if (quote === '"' || quote === "'" || quote === "`") {
    const end = raw.indexOf(quote, 1);
    return end === -1 ? raw.slice(1) : raw.slice(1, end);
  }
  const comment = raw.search(/\s#/);
  return (comment === -1 ? raw : raw.slice(0, comment)).trim();
}

function envFiles(dir: string, depth: number): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (NOT_THE_APPS.has(entry.name) || depth >= MAX_DEPTH) return [];
      return envFiles(full, depth + 1);
    }
    if (!entry.isFile() || !ENV_FILE.test(entry.name) || ENV_EXAMPLES.has(entry.name)) return [];
    return [full];
  });
}

/** The values set in the app's .env files, at its root and below, of 8 characters or more. */
export function envFileValues(root: string): string[] {
  const values = new Set<string>();
  for (const file of envFiles(root, 0)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const raw = ENV_LINE.exec(line)?.[1];
      if (raw === undefined) continue;
      const value = envValue(raw.trim());
      if (value.length >= MIN_SECRET_LENGTH) values.add(value);
    }
  }
  return [...values];
}

/** Replaces each value in a text with [redacted]. */
export function createValueRedactor(values: readonly string[]): (text: string) => string {
  // Longest first, so a value that contains another is hidden whole.
  const ordered = [...values].sort((a, b) => b.length - a.length);
  if (ordered.length === 0) return (text) => text;
  return (text) => {
    let out = text;
    for (const value of ordered) {
      if (out.includes(value)) out = out.split(value).join(REDACTED);
    }
    return out;
  };
}
