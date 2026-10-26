// The body guard (PRD-145 FR4): every JSON body Fast parses for app code is refused with
// 400 before any schema or handler when it carries a prototype key or breaks a limit.
// One walk right after JSON.parse (which is iterative, so depth cannot overflow it), with
// an explicit stack, so a body nested 100,000 deep is refused rather than crashing.

import {
  DEFAULT_JSON_MAX_DEPTH,
  DEFAULT_JSON_MAX_KEYS,
  DEFAULT_JSON_MAX_STRING_LENGTH,
} from "../config/keys";
import type { ValidationIssue } from "./error";

/** The JSON limits, each a number or `false` for none. */
export interface JsonLimits {
  readonly maxDepth: number | false;
  readonly maxKeys: number | false;
  readonly maxStringLength: number | false;
}

export const DEFAULT_JSON_LIMITS: JsonLimits = {
  maxDepth: DEFAULT_JSON_MAX_DEPTH,
  maxKeys: DEFAULT_JSON_MAX_KEYS,
  maxStringLength: DEFAULT_JSON_MAX_STRING_LENGTH,
};

// On globalThis so the CLI's copy of core and the app's resolve to one setting and one
// set of guarded bodies, however each was loaded.
const LIMITS = Symbol.for("fast.json.limits");
const GUARDED = Symbol.for("fast.json.guarded");

type GuardGlobals = { [LIMITS]?: JsonLimits; [GUARDED]?: WeakSet<object> };

function globals(): GuardGlobals {
  return globalThis as GuardGlobals;
}

function guardedBodies(): WeakSet<object> {
  const store = globals();
  store[GUARDED] ??= new WeakSet();
  return store[GUARDED];
}

/** Sets the limits every later parse uses: the server calls it once with `security.json`. */
export function configureJsonGuard(limits: Partial<JsonLimits> = {}): void {
  globals()[LIMITS] = { ...DEFAULT_JSON_LIMITS, ...limits };
}

/** The limits in force: the configured ones, else the defaults. */
export function jsonLimits(): JsonLimits {
  return globals()[LIMITS] ?? DEFAULT_JSON_LIMITS;
}

const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

interface Frame {
  readonly value: object;
  readonly depth: number;
  readonly parent: Frame | undefined;
  readonly key: string | number | undefined;
}

// Built only on failure, from parent links, so the walk itself stays linear.
function pathOf(frame: Frame | undefined, last?: string | number): Array<string | number> {
  const path: Array<string | number> = last === undefined ? [] : [last];
  for (let at = frame; at?.key !== undefined; at = at.parent) path.push(at.key);
  return path.reverse();
}

function exceeds(length: number, limit: number | false): limit is number {
  return limit !== false && length > limit;
}

/**
 * The first thing in a parsed JSON value the guard refuses, with its path from the
 * root, or undefined when it passes.
 */
export function checkJson(
  root: unknown,
  limits: JsonLimits = jsonLimits(),
): ValidationIssue | undefined {
  const { maxDepth, maxKeys, maxStringLength } = limits;
  const tooLong = `String longer than ${String(maxStringLength)} characters`;
  if (typeof root === "string") {
    return exceeds(root.length, maxStringLength) ? { path: [], message: tooLong } : undefined;
  }
  if (root === null || typeof root !== "object") return undefined;
  if (exceeds(1, maxDepth)) return { path: [], message: `Nested deeper than ${maxDepth} levels` };

  const stack: Frame[] = [{ value: root, depth: 1, parent: undefined, key: undefined }];
  const visit = (
    frame: Frame,
    key: string | number,
    child: unknown,
  ): ValidationIssue | undefined => {
    if (typeof child === "string") {
      return exceeds(child.length, maxStringLength)
        ? { path: pathOf(frame, key), message: tooLong }
        : undefined;
    }
    if (child === null || typeof child !== "object") return undefined;
    const depth = frame.depth + 1;
    if (exceeds(depth, maxDepth)) {
      return { path: pathOf(frame, key), message: `Nested deeper than ${maxDepth} levels` };
    }
    stack.push({ value: child, depth, parent: frame, key });
    return undefined;
  };

  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    if (Array.isArray(frame.value)) {
      const items = frame.value as unknown[];
      for (let index = 0; index < items.length; index++) {
        const issue = visit(frame, index, items[index]);
        if (issue !== undefined) return issue;
      }
      continue;
    }
    const object = frame.value as Record<string, unknown>;
    const keys = Object.keys(object);
    if (exceeds(keys.length, maxKeys)) {
      return { path: pathOf(frame), message: `More than ${maxKeys} keys in one object` };
    }
    for (const key of keys) {
      // Checked before the value is read: reading an own "__proto__" is harmless, but
      // nothing past this point should see such a key at all.
      if (PROTOTYPE_KEYS.has(key)) {
        return { path: pathOf(frame, key), message: `Key "${key}" is not allowed` };
      }
      if (exceeds(key.length, maxStringLength)) {
        return {
          path: pathOf(frame, key),
          message: `Key longer than ${maxStringLength} characters`,
        };
      }
      const issue = visit(frame, key, object[key]);
      if (issue !== undefined) return issue;
    }
  }
  return undefined;
}

export type JsonRead =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly malformed: boolean; readonly issue: ValidationIssue };

/**
 * Parses a JSON body and runs the guard on it. The issue's path is relative to the
 * body. A value that passes is remembered, so `route()` does not walk it again.
 */
export function parseJsonBody(text: string, limits: JsonLimits = jsonLimits()): JsonRead {
  const read = parseAndCheck(text, (value) => checkJson(value, limits));
  if (read.ok && read.value !== null && typeof read.value === "object") {
    guardedBodies().add(read.value);
  }
  return read;
}

function parseAndCheck(
  text: string,
  check: (value: unknown) => ValidationIssue | undefined,
): JsonRead {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, malformed: true, issue: { path: [], message: "Malformed JSON" } };
  }
  const issue = check(value);
  return issue === undefined ? { ok: true, value } : { ok: false, malformed: false, issue };
}

/**
 * The guard for a body parsed elsewhere (another host's parser, a test): undefined when
 * it passes or was already checked. A body that passes is remembered too.
 */
export function checkParsedBody(value: unknown): ValidationIssue | undefined {
  if (value === null || typeof value !== "object") return checkJson(value);
  const guarded = guardedBodies();
  if (guarded.has(value)) return undefined;
  const issue = checkJson(value);
  if (issue === undefined) guarded.add(value);
  return issue;
}

function prefixed(issue: ValidationIssue, ...head: Array<string | number>): ValidationIssue {
  return { path: [...head, ...issue.path], message: issue.message };
}

// The `{ id, args }` envelope is Fast's, not the app's: the limits apply to each argument
// on its own, so the function id never meets maxStringLength and an argument gets the
// full depth. Prototype keys are refused anywhere, the envelope included.
function checkRpcEnvelope(payload: unknown, limits: JsonLimits): ValidationIssue | undefined {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return checkJson(payload, limits);
  }
  const envelope = payload as Record<string, unknown>;
  for (const key of Object.keys(envelope)) {
    if (PROTOTYPE_KEYS.has(key)) return { path: [key], message: `Key "${key}" is not allowed` };
    const value = envelope[key];
    if (key === "id" && typeof value === "string") continue;
    if (key === "args" && Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) {
        const issue = checkJson(value[index], limits);
        if (issue !== undefined) return prefixed(issue, "args", index);
      }
      continue;
    }
    const issue = checkJson(value, limits);
    if (issue !== undefined) return prefixed(issue, key);
  }
  return undefined;
}

/** `parseJsonBody` for an `rpc()` call: the limits apply to the arguments, not the envelope. */
export function parseRpcPayload(text: string, limits: JsonLimits = jsonLimits()): JsonRead {
  return parseAndCheck(text, (value) => checkRpcEnvelope(value, limits));
}
