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
const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/;

export interface EnvEntry {
  key: string;
  value: string;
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

/** One .env file's entries, as Bun reads it: quotes, `export`, comments, multi-line values. */
export function parseEnvText(text: string): EnvEntry[] {
  const lines = text.split(/\r?\n/);
  const out: EnvEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = ENV_LINE.exec(lines[i] ?? "");
    if (match === null) continue;
    const key = match[1] ?? "";
    let raw = (match[2] ?? "").trim();
    const quote = raw[0];
    if (quote === '"' || quote === "'" || quote === "`") {
      // A quoted value runs to its closing quote, on this line or a later one.
      let body = raw.slice(1);
      let end = body.indexOf(quote);
      while (end === -1 && i + 1 < lines.length) {
        i += 1;
        body = `${body}\n${lines[i] ?? ""}`;
        end = body.indexOf(quote);
      }
      let value = end === -1 ? body : body.slice(0, end);
      if (quote === '"') value = value.replaceAll("\\n", "\n");
      out.push({ key, value });
      continue;
    }
    const comment = raw.search(/\s#/);
    raw = (comment === -1 ? raw : raw.slice(0, comment)).trim();
    out.push({ key, value: raw });
  }
  return out;
}

/** The entries of the app's .env files, at its root and below, with values of 8 or more. */
export function envFileEntries(root: string): EnvEntry[] {
  const out: EnvEntry[] = [];
  for (const file of envFiles(root, 0)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const entry of parseEnvText(text)) {
      if (entry.value.length >= MIN_SECRET_LENGTH) out.push(entry);
    }
  }
  return out;
}

/** The values set in the app's .env files, at its root and below, of 8 characters or more. */
export function envFileValues(root: string): string[] {
  return [...new Set(envFileEntries(root).map((entry) => entry.value))];
}

/** Long, no spaces or slashes, letters and digits both: a generated key more than a word. */
function looksGenerated(value: string): boolean {
  return value.length >= 16 && !/[\s/]/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);
}

/**
 * The values a commit must never hold: those under a key naming a secret, a URL carrying
 * credentials, or a value that looks generated. A path, a port or a site name may well appear
 * in the code, and refusing those would refuse every checkpoint.
 */
export function envSecretValues(root: string): string[] {
  const values = envFileEntries(root)
    .filter(
      (entry) =>
        isSecretKey(entry.key) || URL_CREDENTIALS.test(entry.value) || looksGenerated(entry.value),
    )
    .map((entry) => entry.value);
  return [...new Set(values)];
}

/** Each way a command may print a value: as is, JSON-escaped, base64, base64url and hex. */
function shownForms(value: string): string[] {
  const bytes = Buffer.from(value, "utf8");
  const hex = bytes.toString("hex");
  return [
    value,
    JSON.stringify(value).slice(1, -1),
    bytes.toString("base64"),
    bytes.toString("base64").replace(/=+$/, ""),
    bytes.toString("base64url"),
    hex,
    hex.toUpperCase(),
  ];
}

/** Replaces each value, in each form a command may print it, with [redacted]. */
export function createValueRedactor(values: readonly string[]): (text: string) => string {
  const forms = new Set<string>();
  for (const value of values) {
    for (const form of shownForms(value)) if (form.length >= MIN_SECRET_LENGTH) forms.add(form);
  }
  // Longest first, so a form that contains another is hidden whole.
  const ordered = [...forms].sort((a, b) => b.length - a.length);
  if (ordered.length === 0) return (text) => text;
  return (text) => {
    let out = text;
    for (const form of ordered) {
      if (out.includes(form)) out = out.split(form).join(REDACTED);
    }
    return out;
  };
}

/** Redacts every string of an object or array in place, so references to its parts still hold. */
export function redactInPlace(node: unknown, redact: (text: string) => string): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item: unknown = node[i];
      if (typeof item === "string") node[i] = redact(item);
      else redactInPlace(item, redact);
    }
    return;
  }
  if (node === null || typeof node !== "object") return;
  const record = node as Record<string, unknown>;
  for (const [key, item] of Object.entries(record)) {
    if (typeof item === "string") record[key] = redact(item);
    else redactInPlace(item, redact);
  }
}
