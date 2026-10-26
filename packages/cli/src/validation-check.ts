// PRD-145 FR3: under validation: "required" (the default), each route handler that reads
// body, query, params or headers, and each rpc() with parameters, needs a schema.
// `fast build` fails on what this finds; `fast dev` prints it and shows it in the overlay.
// Read from source, never by running the app: see compiler/src/endpoint-inputs.ts.

import { readFileSync, statSync } from "node:fs";
import { relative, sep } from "node:path";

import {
  AMBIGUOUS_RPC,
  type InputPart,
  routeHandlerInputs,
  rpcInputs,
} from "../../compiler/src/endpoint-inputs";
import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";
import {
  DEFAULT_VALIDATION,
  type ValidationMode,
  type ValidationSetting,
} from "../../core/src/validation/mode";
import { findServerModules } from "./rpc-modules";

/** The `validation` block of fast.config.ts, when it is an object. */
interface FastValidationConfig {
  responses?: boolean;
}

export interface EndpointProblem {
  /** The file, relative to the app, with forward slashes. */
  file: string;
  /** The export: `GET`, `createRiff`. */
  name: string;
  /** What `fast build` prints: the problem, then how to fix it. */
  text: string;
}

const REQUIRED = `(validation: "required")`;
const OPTIONAL_HINT = `or set validation: "optional".`;

const EXAMPLES: Record<InputPart, string> = {
  body: "z.object({ title: z.string() })",
  query: "z.object({ q: z.string() })",
  params: "z.object({ id: z.string() })",
  headers: "z.object({ authorization: z.string() })",
};

/**
 * Throws when `value` is not a `validation` setting. Only the shape: an object's fields
 * are checked by the validator from CONFIG_KEYS.
 */
export function checkValidationValue(value: unknown): void {
  if (value === "required" || value === "optional" || value === false) return;
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return;
  const shown = typeof value === "string" ? JSON.stringify(value) : String(value);
  throw new Error(
    `fast.config.ts: validation must be "required", "optional", false or { responses: false }, not ${shown}.`,
  );
}

/** `validation` of a validated config: an object keeps input `"required"` and sets its fields. */
export function readValidationConfig(validation: unknown): ValidationSetting {
  if (validation === undefined) return DEFAULT_VALIDATION;
  if (typeof validation === "object" && validation !== null) {
    return {
      mode: DEFAULT_VALIDATION.mode,
      responses: (validation as FastValidationConfig).responses ?? DEFAULT_VALIDATION.responses,
    };
  }
  return { mode: validation as ValidationMode, responses: DEFAULT_VALIDATION.responses };
}

function listed(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

function routeProblems(file: string, source: string): Omit<EndpointProblem, "file">[] {
  const out: Omit<EndpointProblem, "file">[] = [];
  for (const handler of routeHandlerInputs(file, source)) {
    if (handler.unknown !== undefined) {
      out.push({
        name: handler.name,
        text:
          `✗ ${file}: ${handler.name} ${handler.unknown}, so Fast cannot tell whether it reads ` +
          `body, query, params or headers ${REQUIRED}.\n` +
          (handler.schemas === null
            ? `  Destructure what it uses, as ${handler.name}({ request, locals }), ` +
              `or use route({ ... }, handler), ${OPTIONAL_HINT}`
            : `  Give route() a schema for each part the handler reads, ` +
              `e.g. route({ body: ${EXAMPLES.body} }, handler), ${OPTIONAL_HINT}`),
      });
      continue;
    }
    if (handler.unchecked.length === 0) continue;
    const parts = handler.unchecked;
    const first = parts[0] as InputPart;
    out.push({
      name: handler.name,
      text:
        `✗ ${file}: ${handler.name} reads ${listed(parts)} but has no schema for ` +
        `${parts.length === 1 ? "it" : "them"} ${REQUIRED}.\n` +
        `  Use route({ ${parts.map((part) => `${part}: schema`).join(", ")} }, handler), ` +
        `e.g. route({ ${first}: ${EXAMPLES[first]} }, handler), ${OPTIONAL_HINT}`,
    });
  }
  return out;
}

function rpcProblems(file: string, source: string): Omit<EndpointProblem, "file">[] {
  const out: Omit<EndpointProblem, "file">[] = [];
  for (const fn of rpcInputs(file, source)) {
    if (fn.hasSchema || !fn.takesArguments) continue;
    const takes =
      fn.unknown === undefined
        ? "takes arguments"
        : Object.is(fn.unknown, AMBIGUOUS_RPC)
          ? `may take arguments (Fast ${fn.unknown})`
          : `may take arguments (its function ${fn.unknown})`;
    out.push({
      name: fn.name,
      text:
        `✗ ${file}: ${fn.name} ${takes} but has no schema ${REQUIRED}.\n` +
        `  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), ${OPTIONAL_HINT}`,
    });
  }
  return out;
}

function relativeFile(projectPath: string, file: string): string {
  return relative(projectPath, file).split(sep).join("/");
}

function problemsIn(
  projectPath: string,
  file: string,
  kind: "route" | "server",
): EndpointProblem[] {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    // Deleted between the listing and the read: nothing to check.
    return [];
  }
  const rel = relativeFile(projectPath, file);
  const found = kind === "route" ? routeProblems(rel, source) : rpcProblems(rel, source);
  return found.map((problem) => ({ file: rel, ...problem }));
}

function sorted(problems: EndpointProblem[]): EndpointProblem[] {
  return problems.sort((a, b) => (a.file === b.file ? 0 : a.file < b.file ? -1 : 1));
}

/** Each endpoint in `routeFiles` and `serverFiles` that takes input without a schema. */
export function endpointProblems(
  projectPath: string,
  routeFiles: readonly string[],
  serverFiles: readonly string[],
): EndpointProblem[] {
  return sorted([
    ...routeFiles.flatMap((file) => problemsIn(projectPath, file, "route")),
    ...serverFiles.flatMap((file) => problemsIn(projectPath, file, "server")),
  ]);
}

/**
 * `endpointProblems()` for a dev server: each call lists the files again and parses only
 * those whose size or modification time changed since the last call.
 */
export function createEndpointCheck(
  projectPath: string,
  files: () => { routes: readonly string[]; server: readonly string[] },
): () => EndpointProblem[] {
  const cache = new Map<string, { stamp: string; problems: EndpointProblem[] }>();
  return () => {
    const { routes, server } = files();
    const seen = new Set<string>();
    const all: EndpointProblem[] = [];
    const collect = (file: string, kind: "route" | "server"): void => {
      const key = `${kind}\0${file}`;
      seen.add(key);
      let stamp: string;
      try {
        const stat = statSync(file);
        stamp = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        return;
      }
      const cached = cache.get(key);
      if (cached?.stamp === stamp) {
        all.push(...cached.problems);
        return;
      }
      const problems = problemsIn(projectPath, file, kind);
      cache.set(key, { stamp, problems });
      all.push(...problems);
    };
    for (const file of routes) collect(file, "route");
    for (const file of server) collect(file, "server");
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
    return sorted(all);
  };
}

/** How old `fast dev`'s list of server modules may get on the page-load path. */
export const SERVER_MODULE_LIST_MAX_AGE_MS = 30_000;

export interface DevEndpointCheck {
  /** The problems now: changed files are read again, the module list kept per its age. */
  check: () => EndpointProblem[];
  /** Lists server modules again on the next check: the file watcher calls it. */
  invalidate: () => void;
}

/**
 * `fast dev`'s check. Route files come from the dev route index; server modules from a
 * recursive listing, which is cached so page traffic does not walk the app every second.
 * The listing is redone after the watcher's `invalidate()` and, for a `.server.ts`
 * outside the watched routes folder, when it is older than `maxListAgeMs`.
 */
export function createDevEndpointCheck(options: {
  projectPath: string;
  routeFiles: () => readonly string[];
  listServerModules?: (projectPath: string) => string[];
  now?: () => number;
  maxListAgeMs?: number;
}): DevEndpointCheck {
  const list = options.listServerModules ?? findServerModules;
  const now = options.now ?? Date.now;
  const maxAge = options.maxListAgeMs ?? SERVER_MODULE_LIST_MAX_AGE_MS;
  let serverModules: { files: string[]; listedAt: number } | null = null;
  const check = createEndpointCheck(options.projectPath, () => {
    if (serverModules === null || now() - serverModules.listedAt >= maxAge) {
      serverModules = { files: list(options.projectPath), listedAt: now() };
    }
    return { routes: options.routeFiles(), server: serverModules.files };
  });
  return {
    check,
    invalidate: () => {
      serverModules = null;
    },
  };
}

/** The summary line `fast build` ends with. */
export function problemSummary(problems: readonly EndpointProblem[]): string {
  const count = problems.length;
  return (
    `${count} ${count === 1 ? "endpoint takes" : "endpoints take"} input without a schema. ` +
    `Add schemas, or set validation: "optional" in fast.config.ts.`
  );
}

/**
 * A script for every dev page while problems remain: shows them in the dev error overlay,
 * which ERROR_OVERLAY_SCRIPT installs earlier in the head.
 */
export function validationOverlayScript(problems: readonly EndpointProblem[]): string {
  if (problems.length === 0) return "";
  const message = problems.map((problem) => problem.text).join("\n\n");
  const args = [
    `Input without a schema (validation: "required")`,
    message,
    `${problemSummary(problems)}\nfast build fails until then.`,
  ]
    .map((value) => JSON.stringify(value).replace(/</g, "\\u003c"))
    .join(", ");
  return `<script${_INLINE_MARK}>window.__fastShowError&&window.__fastShowError(${args})</script>`;
}
