// @fast/core/env: typed environment variables (PRD-129). An app declares them once in env.ts;
// `fast dev` and `fast start` check them before any route loads, and the client build inlines
// only the `client` keys. Every validator, built-in or not, is a Standard Schema: one path.

import type { StandardOutput, StandardSchemaV1 } from "../socket/standard-schema";
import type { ValidationIssue } from "../validation/error";

/** What a validator says about itself, for errors and `.env.example`. */
export interface EnvKind {
  /** As `.env.example` shows it: `url`, `number`, `one of "a", "b"`. */
  readonly type: string;
  /** As an error says it: `a URL`, `true or false`. */
  readonly expected: string;
}

/** A built-in validator: a Standard Schema over the raw string, with its modifiers. */
export interface EnvValidator<Output> extends StandardSchemaV1<string | undefined, Output> {
  readonly "~env": EnvKind & { readonly required: boolean; readonly hasDefault: boolean };
  /** A missing or empty value is `undefined` instead of a problem. */
  optional(): EnvValidator<Output | undefined>;
  /** A missing or empty value is `value` instead of a problem. */
  default(value: NonNullable<Output>): EnvValidator<NonNullable<Output>>;
}

export type EnvSchema = Record<string, StandardSchemaV1>;

type ClientKeysChecked<C> = { [K in keyof C]: K extends `PUBLIC_${string}` ? C[K] : never };

type EnvValues<S> = {
  readonly [K in keyof S]: S[K] extends StandardSchemaV1 ? StandardOutput<S[K]> : never;
};

export interface EnvDefinition {
  readonly server?: EnvSchema;
  readonly client?: EnvSchema;
}

export interface EnvCheck {
  values: Record<string, unknown>;
  issues: ValidationIssue[];
}

/** What `defineEnv()` throws: every problem, listed in its message. */
export interface EnvError extends Error {
  readonly name: "EnvError";
  readonly issues: readonly ValidationIssue[];
}

/**
 * `throw`: a problem throws (app code, tests). `defer`: the CLI reads the problems back and
 * reports them before any route loads. `client`: `fast build`, which only needs the keys it
 * inlines, so a server secret absent on the build machine is not a problem.
 */
export type EnvMode = "throw" | "defer" | "client";

interface EnvState {
  mode: EnvMode;
  last?: { definition: EnvDefinition; values: Record<string, unknown>; issues: ValidationIssue[] };
}

// On globalThis: the CLI and the app's env.ts can load two copies of this module.
const STATE_KEY = Symbol.for("fast.env");

/** @internal The mode and the last definition, shared with the CLI. */
export function _envState(): EnvState {
  const holder = globalThis as unknown as Record<symbol, EnvState | undefined>;
  holder[STATE_KEY] ??= { mode: "throw" };
  return holder[STATE_KEY];
}

/** @internal */
export function _resetEnvState(): void {
  const state = _envState();
  state.mode = "throw";
  delete state.last;
}

// ---------------------------------------------------------------------------
// Built-in validators
// ---------------------------------------------------------------------------

type Coerce<Output> = (raw: string) => { ok: true; value: Output } | { ok: false };

interface Settings<Output> {
  kind: EnvKind;
  coerce: Coerce<Output>;
  required: boolean;
  fallback?: { value: unknown };
}

function validator<Output>(settings: Settings<Output>): EnvValidator<Output> {
  const { kind, coerce, required, fallback } = settings;
  function validate(raw: unknown): { value: Output } | { issues: [{ message: string }] } {
    if (raw === undefined || Object.is(raw, "")) {
      if (fallback !== undefined) return { value: fallback.value as Output };
      if (!required) return { value: undefined as Output };
      return { issues: [{ message: `missing, expected ${kind.expected}` }] };
    }
    const coerced = typeof raw === "string" ? coerce(raw) : { ok: false as const };
    if (coerced.ok) return { value: coerced.value };
    return { issues: [{ message: `invalid, expected ${kind.expected}` }] };
  }
  return {
    "~standard": { version: 1, vendor: "fast", validate },
    "~env": { ...kind, required: required && fallback === undefined, hasDefault: !!fallback },
    // A default set earlier still applies: optional() only stops a missing value failing.
    optional: () => validator<Output | undefined>({ kind, coerce, required: false, fallback }),
    default: (value) =>
      validator<NonNullable<Output>>({
        kind,
        coerce: coerce as Coerce<NonNullable<Output>>,
        required: false,
        fallback: { value },
      }),
  };
}

const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Any non-empty string. */
export function string(): EnvValidator<string> {
  return validator<string>({
    kind: { type: "string", expected: "a string" },
    coerce: (raw) => ({ ok: true, value: raw }),
    required: true,
  });
}

/** A decimal number, such as `3000` or `0.5`. */
export function number(): EnvValidator<number> {
  return validator<number>({
    kind: { type: "number", expected: "a number" },
    coerce: (raw) => {
      const text = raw.trim();
      const value = Number(text);
      return DECIMAL.test(text) && Number.isFinite(value) ? { ok: true, value } : { ok: false };
    },
    required: true,
  });
}

/** `true`, `false`, `1` or `0`, in any case. */
export function boolean(): EnvValidator<boolean> {
  return validator<boolean>({
    kind: { type: "boolean", expected: "true or false" },
    coerce: (raw) => {
      const text = raw.trim().toLowerCase();
      if (text === "true" || text === "1") return { ok: true, value: true };
      if (text === "false" || text === "0") return { ok: true, value: false };
      return { ok: false };
    },
    required: true,
  });
}

/** An absolute URL, kept as its string. */
export function url(): EnvValidator<string> {
  return validator<string>({
    kind: { type: "url", expected: "a URL" },
    coerce: (raw) => (URL.canParse(raw.trim()) ? { ok: true, value: raw.trim() } : { ok: false }),
    required: true,
  });
}

/** One of the listed strings. */
export function oneOf<const Values extends readonly [string, ...string[]] | readonly string[]>(
  values: Values,
): EnvValidator<Values[number]> {
  if (values.length === 0) throw new Error("oneOf() needs at least one value");
  const listed = values.map((value) => JSON.stringify(value)).join(", ");
  return validator<Values[number]>({
    kind: { type: `one of ${listed}`, expected: `one of ${listed}` },
    coerce: (raw) => (values.includes(raw) ? { ok: true, value: raw } : { ok: false }),
    required: true,
  });
}

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== "object" || value === null) return false;
  const standard = (value as { "~standard"?: { validate?: unknown } })["~standard"];
  return typeof standard?.validate === "function";
}

function builtInKind(schema: StandardSchemaV1): EnvValidator<unknown>["~env"] | undefined {
  return (schema as Partial<EnvValidator<unknown>>)["~env"];
}

type KeyResult = { value: unknown } | { issues: ValidationIssue[] };

function issue(key: string, message: string): { issues: ValidationIssue[] } {
  return { issues: [{ path: [key], message }] };
}

function checkKey(key: string, schema: StandardSchemaV1, raw: string | undefined): KeyResult {
  const input = raw === "" ? undefined : raw;
  let result: ReturnType<StandardSchemaV1["~standard"]["validate"]>;
  try {
    result = schema["~standard"].validate(input);
  } catch {
    // The error may quote the value, so it is not shown.
    return issue(key, "invalid (validator threw)");
  }
  if (result instanceof Promise) {
    // Settled, so an async validator's rejection is not reported as unhandled.
    result.catch(() => {});
    return issue(key, "validator is async; env validators must be synchronous");
  }
  if (result.issues === undefined) return { value: result.value };
  // A built-in's messages never hold the value. Another schema's may quote it in any form
  // (JSON-escaped, truncated), so only the key and the schema's name are shown.
  if (builtInKind(schema) !== undefined) {
    return { issues: result.issues.map((entry) => ({ path: [key], message: entry.message })) };
  }
  const state = input === undefined ? "missing" : "invalid";
  return issue(key, `${state} (${schema["~standard"].vendor} schema)`);
}

function definitionIssues(definition: EnvDefinition): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const server = definition.server ?? {};
  const client = definition.client ?? {};
  for (const [side, schema] of [
    ["server", server],
    ["client", client],
  ] as const) {
    for (const [key, entry] of Object.entries(schema)) {
      if (!isStandardSchema(entry)) {
        issues.push({
          path: [key],
          message:
            "is not a validator: use string(), number(), boolean(), url(), oneOf() or a Standard Schema",
        });
      }
      if (Object.is(side, "client") && !key.startsWith("PUBLIC_")) {
        issues.push({
          path: [key],
          message: `a client key must start with PUBLIC_ (rename it PUBLIC_${key})`,
        });
      }
      if (Object.is(side, "client") && Object.hasOwn(server, key)) {
        issues.push({ path: [key], message: "declared in both server and client" });
      }
    }
  }
  return issues;
}

/** Validates `source` against the definition. Never throws, never reads process.env itself. */
export function checkEnv(
  definition: EnvDefinition,
  source: Readonly<Record<string, string | undefined>>,
): EnvCheck {
  const issues = definitionIssues(definition);
  if (issues.length > 0) return { values: {}, issues };
  const values: Record<string, unknown> = {};
  for (const schema of [definition.server ?? {}, definition.client ?? {}]) {
    for (const [key, entry] of Object.entries(schema)) {
      const result = checkKey(key, entry, source[key]);
      if ("issues" in result) issues.push(...result.issues);
      else values[key] = result.value;
    }
  }
  return { values, issues };
}

/** True for a key declared under `client`. */
export function isClientIssue(definition: EnvDefinition, issue: ValidationIssue): boolean {
  const key = issue.path[0];
  return typeof key === "string" && Object.hasOwn(definition.client ?? {}, key);
}

/** The listing every report of a bad environment shows: terminal, error page and overlay. */
export function formatEnvIssues(issues: readonly ValidationIssue[], file = "env.ts"): string {
  const keys = issues.map((issue) => String(issue.path[0] ?? ""));
  const width = Math.max(...keys.map((key) => key.length)) + 3;
  return [
    `Environment is not valid (${file}):`,
    ...issues.map((issue, index) => `  ${(keys[index] ?? "").padEnd(width)}${issue.message}`),
    "Set them in .env or the process environment. See .env.example.",
  ].join("\n");
}

export function isEnvError(value: unknown): value is EnvError {
  return value instanceof Error && Object.is(value.name, "EnvError");
}

function envError(issues: readonly ValidationIssue[]): EnvError {
  const failure = new Error(formatEnvIssues(issues));
  failure.name = "EnvError";
  return Object.assign(failure, { issues }) as EnvError;
}

function processEnv(): Record<string, string | undefined> {
  // The browser has no process. A client bundle never runs env.ts, so this is for
  // code that calls defineEnv() itself in the browser: it sees no variables.
  const holder = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return holder.process?.env ?? {};
}

/**
 * Declares the app's environment variables, and reads them: each key from `process.env`,
 * coerced and validated. Throws an `EnvError` listing every missing or invalid key.
 * `client` keys must start with `PUBLIC_`; they are the only ones the browser sees.
 */
export function defineEnv<
  Server extends EnvSchema = Record<never, never>,
  Client extends EnvSchema = Record<never, never>,
>(schema: {
  server?: Server;
  client?: Client & ClientKeysChecked<Client>;
}): EnvValues<Server> & EnvValues<Client> {
  const definition: EnvDefinition = { server: schema.server ?? {}, client: schema.client ?? {} };
  const { values, issues } = checkEnv(definition, processEnv());
  const state = _envState();
  state.last = { definition, values, issues };
  const fatal = Object.is(state.mode, "client")
    ? issues.filter((issue) => isClientIssue(definition, issue))
    : issues;
  if (fatal.length > 0 && !Object.is(state.mode, "defer")) throw envError(fatal);
  const frozen = Object.freeze(values);
  if (!Object.is(state.mode, "client")) return frozen as EnvValues<Server> & EnvValues<Client>;
  // `fast build` pre-renders static pages, where a server key need not be set. Reading one
  // that is not throws, rather than baking undefined into the page.
  const server = definition.server ?? {};
  return new Proxy(frozen, {
    get(target, key, receiver) {
      if (typeof key === "string" && Object.hasOwn(server, key) && !Object.hasOwn(target, key)) {
        throw envBuildError(key);
      }
      return Reflect.get(target, key, receiver);
    },
  }) as EnvValues<Server> & EnvValues<Client>;
}

/** What reading an unset server key throws while `fast build` pre-renders. */
export interface EnvBuildError extends Error {
  readonly name: "EnvBuildError";
  readonly key: string;
}

function envBuildError(key: string): EnvBuildError {
  const failure = new Error(
    `env.${key} is a server variable, not set where fast build runs. A static page renders ` +
      `at build time: set ${key} for the build, or drop renderMode = "static" so the page ` +
      `reads it per request.`,
  );
  failure.name = "EnvBuildError";
  return Object.assign(failure, { key }) as EnvBuildError;
}

export function isEnvBuildError(value: unknown): value is EnvBuildError {
  return value instanceof Error && Object.is(value.name, "EnvBuildError");
}

/** One key as `.env.example` lists it. */
export interface EnvRow {
  readonly key: string;
  readonly side: "server" | "client";
  readonly type: string;
  readonly required: boolean;
  readonly hasDefault: boolean;
}

function describeSchema(schema: StandardSchemaV1): Omit<EnvRow, "key" | "side"> {
  const builtIn = builtInKind(schema);
  if (builtIn !== undefined) {
    return { type: builtIn.type, required: builtIn.required, hasDefault: builtIn.hasDefault };
  }
  // A schema that accepts nothing is optional; one that throws or answers asynchronously is
  // taken as required.
  let required = true;
  try {
    const result = schema["~standard"].validate(undefined);
    if (result instanceof Promise) result.catch(() => {});
    else required = result.issues !== undefined;
  } catch {
    required = true;
  }
  return { type: `${schema["~standard"].vendor} schema`, required, hasDefault: false };
}

/** Each declared key, server keys first, as `fast env example` writes them. */
export function describeEnv(definition: EnvDefinition): EnvRow[] {
  const rows: EnvRow[] = [];
  for (const [side, schema] of [
    ["server", definition.server ?? {}],
    ["client", definition.client ?? {}],
  ] as const) {
    for (const [key, entry] of Object.entries(schema)) {
      if (!isStandardSchema(entry)) continue;
      rows.push({ key, side, ...describeSchema(entry) });
    }
  }
  return rows;
}
