// PRD-144: a preference declared in fast.config.ts, in the one form the head script, the
// server and preference() all read. The CLI validates the config first; these readers trust it.

import type { FastPreferenceConfig } from "../config";

export type PreferenceValue = string | number;

/** Where the applied value goes on `<html>`. */
export type PreferenceTarget = { attribute: string } | { classPrefix: string } | { cssVar: string };

export interface PreferenceSpec {
  name: string;
  /** `fast-pref-<name>`. */
  cookie: string;
  /** A closed list of values. */
  values?: readonly string[];
  /** `type: "number"`. */
  range?: { min: number; max: number; step?: number };
  /** `type: "string"`: matched against the whole value. */
  pattern?: { source: string; flags: string };
  default: PreferenceValue;
  /** Set when "system" is a choice: the media query and the value for each outcome. */
  system?: { query: string; match: PreferenceValue; else: PreferenceValue };
  target: PreferenceTarget;
  /** `color-scheme` for the media query's outcome, when it is `prefers-color-scheme`. */
  colorScheme?: { match: "light" | "dark"; else: "light" | "dark" };
  /** The `apply` function's source, as a function expression. */
  apply?: string;
}

export const PREFERENCE_COOKIE_PREFIX = "fast-pref-";

/** What preference() needs when the head script did not run: each default and system query. */
export interface PreferenceFallback {
  d: PreferenceValue;
  q?: string;
  m?: PreferenceValue;
  e?: PreferenceValue;
}

/** The head script's attribute holding each PreferenceFallback, read when the script is blocked. */
export const PREFERENCE_FALLBACK_ATTRIBUTE = "data-fast-prefs";

/** One year, in seconds. */
export const PREFERENCE_COOKIE_MAX_AGE = 31536000;

// Longer stored values are ignored before any pattern runs, so a tampered cookie cannot
// feed a slow pattern a long input.
export const MAX_STRING_LENGTH = 256;

/**
 * What a CSS variable's value may not hold: a declaration end, a block, a comment, an
 * escape, or a quote or parenthesis left open. The head script is generated with this
 * same pattern.
 */
export const CSS_VAR_UNSAFE = /\/\*|\*\/|[;{}\\"'()]/;

/** A stored number: the head script is generated with this same pattern. */
export const NUMBER_TEXT = /^-?\d{1,15}(?:\.\d{1,15})?$/;

// Flags dropped from a pattern: g and y make RegExp.test stateful, m lets ^ and $ match at a
// line break so one line would pass for the whole value, and d changes nothing a test needs.
const DROPPED_FLAGS = /[gymd]/g;

/** `fontScale` to `data-font-scale`. */
export function defaultAttributeFor(name: string): string {
  return `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** The colour scheme each outcome of `query` means, when it is a `prefers-color-scheme` query. */
export function colorSchemeOf(
  query: string,
): { match: "light" | "dark"; else: "light" | "dark" } | undefined {
  const compact = query.replace(/\s+/g, "").toLowerCase();
  if (Object.is(compact, "(prefers-color-scheme:dark)")) return { match: "dark", else: "light" };
  if (Object.is(compact, "(prefers-color-scheme:light)")) return { match: "light", else: "dark" };
  return undefined;
}

/**
 * A function's source as a function expression: an arrow or function as written, and a
 * method (`apply(value, html) { ... }`) as `function(value, html) { ... }`.
 */
export function applySource(fn: (...args: never[]) => unknown): string {
  const source = fn.toString();
  if (/^(?:async\b|function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.test(source)) return source;
  return `function${source.slice(source.indexOf("("))}`;
}

function targetOf(name: string, config: FastPreferenceConfig): PreferenceTarget {
  const target = config.target;
  if (target === undefined) return { attribute: defaultAttributeFor(name) };
  if (typeof target === "string") return { attribute: target };
  if ("class" in target) return { classPrefix: target.class };
  return { cssVar: target.cssVar };
}

/** A validated `preferences` block, in declaration order. */
export function readPreferenceSpecs(preferences: unknown): PreferenceSpec[] {
  if (typeof preferences !== "object" || preferences === null) return [];
  return Object.entries(preferences as Record<string, FastPreferenceConfig>).map(
    ([name, config]) => {
      const spec: PreferenceSpec = {
        name,
        cookie: `${PREFERENCE_COOKIE_PREFIX}${name}`,
        default: config.default,
        target: targetOf(name, config),
      };
      if ("values" in config && config.values !== undefined) spec.values = [...config.values];
      if (Object.is(config.type, "number")) {
        const { min, max, step } = config as { min: number; max: number; step?: number };
        spec.range = step === undefined ? { min, max } : { min, max, step };
      }
      if (Object.is(config.type, "string")) {
        const pattern = (config as { pattern: RegExp }).pattern;
        spec.pattern = { source: pattern.source, flags: pattern.flags.replace(DROPPED_FLAGS, "") };
      }
      if (config.system !== undefined) {
        spec.system = {
          query: config.system.query,
          match: config.system.match,
          else: config.system.else,
        };
        const scheme = colorSchemeOf(config.system.query);
        if (scheme !== undefined) spec.colorScheme = scheme;
      }
      if (config.apply !== undefined) spec.apply = applySource(config.apply);
      return spec;
    },
  );
}

const patterns = new WeakMap<PreferenceSpec, RegExp>();

function fullPattern(spec: PreferenceSpec): RegExp {
  let pattern = patterns.get(spec);
  if (pattern === undefined) {
    const { source, flags } = spec.pattern ?? { source: "", flags: "" };
    pattern = new RegExp(`^(?:${source})$`, flags);
    patterns.set(spec, pattern);
  }
  return pattern;
}

function onStep(value: number, range: { min: number; step?: number }): boolean {
  if (range.step === undefined) return true;
  const steps = (value - range.min) / range.step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

/**
 * The choice `value` stands for when it is one the preference allows, else undefined. A
 * string is read as the cookie stores it; a number counts only for a number preference.
 * The head script applies the same rules.
 */
export function validPreference(spec: PreferenceSpec, value: unknown): PreferenceValue | undefined {
  const valid = allowedValue(spec, value);
  if (typeof valid === "string" && "cssVar" in spec.target && CSS_VAR_UNSAFE.test(valid)) {
    return undefined;
  }
  return valid;
}

function allowedValue(spec: PreferenceSpec, value: unknown): PreferenceValue | undefined {
  if (Object.is(value, "system") && spec.system !== undefined) return "system";
  if (spec.values !== undefined) {
    return typeof value === "string" && spec.values.includes(value) ? value : undefined;
  }
  if (spec.range !== undefined) {
    let number = value;
    if (typeof value === "string") number = NUMBER_TEXT.test(value) ? Number(value) : undefined;
    if (typeof number !== "number" || !Number.isFinite(number)) return undefined;
    const { min, max } = spec.range;
    return number >= min && number <= max && onStep(number, spec.range) ? number : undefined;
  }
  if (typeof value !== "string" || value.length > MAX_STRING_LENGTH) return undefined;
  return fullPattern(spec).test(value) ? value : undefined;
}

/** The value a choice puts on `<html>`: "system" follows the media query, in the browser only. */
export function resolvedPreference(
  spec: PreferenceSpec,
  choice: PreferenceValue,
  matches: () => boolean,
): PreferenceValue {
  if (!Object.is(choice, "system") || spec.system === undefined) return choice;
  return matches() ? spec.system.match : spec.system.else;
}
