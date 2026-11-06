// Reading the app's .env files again while `fast dev` runs (PRD-129 FR2). Bun loads them
// once, at process start; an edit afterwards has to be applied to process.env by hand,
// with Bun's rules: the same files, the same precedence, and the shell always winning.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The line grammar of the dotenv package, which Bun's loader follows.
const LINE =
  /^\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?$/gm;

function expand(value: string, known: Readonly<Record<string, string | undefined>>): string {
  return value.replace(
    /\\?\$(?:\{(\w+)\}|(\w+))/g,
    (match: string, braced?: string, bare?: string) => {
      if (match.startsWith("\\")) return match.slice(1);
      return known[braced ?? bare ?? ""] ?? "";
    },
  );
}

/**
 * The keys of one .env file. `$NAME` and `${NAME}` expand from earlier keys, then from
 * `environment`, except inside single quotes.
 */
export function parseDotenv(
  text: string,
  environment: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const match of text.replace(/\r\n?/g, "\n").matchAll(LINE)) {
    const key = match[1] as string;
    let value = (match[2] ?? "").trim();
    const quote = value[0];
    const quoted = value.length >= 2 && (quote === "'" || quote === '"' || quote === "`");
    if (quoted && value.endsWith(quote)) value = value.slice(1, -1);
    if (quote === '"' && quoted) value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    if (quote !== "'") value = expand(value, { ...environment, ...parsed });
    parsed[key] = value;
  }
  return parsed;
}

/** The files Bun loads for this NODE_ENV, lowest precedence first. */
export function dotenvFiles(nodeEnv: string | undefined): string[] {
  const mode = nodeEnv === undefined || nodeEnv === "" ? "development" : nodeEnv;
  // Bun leaves .env.local out of tests, so a developer's local values cannot change a run.
  return mode === "test" ? [".env", `.env.${mode}`] : [".env", `.env.${mode}`, ".env.local"];
}

function readDotenv(
  projectPath: string,
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const file of dotenvFiles(environment.NODE_ENV)) {
    const path = join(projectPath, file);
    if (!existsSync(path)) continue;
    Object.assign(merged, parseDotenv(readFileSync(path, "utf8"), { ...environment, ...merged }));
  }
  return merged;
}

/**
 * Returns a function that re-reads the app's .env files into `environment`. A key whose
 * value differs from the files' at creation came from the shell, and is never touched.
 */
export function createDotenvReloader(
  projectPath: string,
  environment: Record<string, string | undefined>,
): () => void {
  let previous = readDotenv(projectPath, environment);
  const fromShell = new Set(
    Object.keys(environment).filter(
      (key) => !Object.hasOwn(previous, key) || !Object.is(environment[key], previous[key]),
    ),
  );
  return () => {
    const next = readDotenv(projectPath, environment);
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      if (fromShell.has(key)) continue;
      if (Object.hasOwn(next, key)) environment[key] = next[key];
      else delete environment[key];
    }
    previous = next;
  };
}
