// PRD-144: the `preferences` block of fast.config.ts. Checked at load by the validator, so
// fast dev, fast build and fast start refuse the same mistakes; an `apply` that is not
// self-contained is refused here, before its source is copied into any page.

import { selfContainedProblem } from "../../compiler/src/self-contained";
import {
  applySource,
  colorSchemeOf,
  CSS_VAR_UNSAFE,
  defaultAttributeFor,
  type PreferenceSpec,
  readPreferenceSpecs,
  validPreference,
} from "../../core/src/preferences/spec";
import { isBuiltServer } from "./embedded-app";
import { editDistance } from "./route-export-warnings";

const FIELDS = [
  "values",
  "type",
  "min",
  "max",
  "step",
  "pattern",
  "default",
  "system",
  "target",
  "apply",
] as const;

const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VALUE = /^[^\s\p{Cc}"'<>`]{1,64}$/u;
const ATTRIBUTE = /^[a-z][a-z0-9_.:-]*$/;
const CLASS_PREFIX = /^[A-Za-z0-9_:-]*$/;
const CSS_VAR = /^--[A-Za-z0-9_-]+$/;
// Attributes that would run code or that Fast and other config keys own.
const RESERVED_ATTRIBUTES = new Set(["style", "class", "lang"]);

/**
 * What apply may use besides its parameters and locals: the language's built-ins and the
 * browser objects a head script reads. Timers and the network are not on the list, and the
 * check refuses the names that build code from strings or write markup. It is a build-time
 * guard against mistakes in code the developer wrote, not a sandbox for untrusted code.
 */
export const APPLY_GLOBALS: ReadonlySet<string> = new Set([
  "undefined",
  "NaN",
  "Infinity",
  "Math",
  "Number",
  "String",
  "Boolean",
  "Array",
  "Object",
  "JSON",
  "RegExp",
  "Date",
  "Map",
  "Set",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "encodeURIComponent",
  "decodeURIComponent",
  "document",
  "window",
  "matchMedia",
  "getComputedStyle",
  "CSS",
  "navigator",
  "console",
]);

function refuse(message: string): never {
  throw new Error(`fast.config.ts: ${message}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shown(value: unknown): string {
  if (typeof value === "function") return "a function";
  if (value instanceof RegExp) return String(value);
  return JSON.stringify(value) ?? String(value);
}

function checkFields(path: string, entry: Record<string, unknown>): void {
  for (const key of Object.keys(entry)) {
    if ((FIELDS as readonly string[]).includes(key)) continue;
    const near = FIELDS.find((field) => editDistance(field, key.toLowerCase()) <= 2);
    const hint =
      near === undefined ? ` Known keys: ${FIELDS.join(", ")}.` : ` Did you mean "${near}"?`;
    refuse(`unknown key "${path}.${key}".${hint}`);
  }
}

// The allowed values, as an error message lists them.
function allowedText(path: string, entry: Record<string, unknown>): string {
  if (Array.isArray(entry.values)) return `one of ${entry.values.map(shown).join(", ")}`;
  if (Object.is(entry.type, "number")) {
    const step = entry.step === undefined ? "" : ` in steps of ${String(entry.step)}`;
    return `a number from ${String(entry.min)} to ${String(entry.max)}${step}`;
  }
  return `a string matching ${path}.pattern`;
}

function checkKind(path: string, entry: Record<string, unknown>): void {
  const hasValues = entry.values !== undefined;
  const hasType = entry.type !== undefined;
  if (hasValues && hasType) refuse(`${path} has both values and type: use one.`);
  if (!hasValues && !hasType) {
    refuse(`${path} needs values (a list) or type: "number" or "string".`);
  }
  const only = (keys: string[], kind: string): void => {
    for (const key of keys) {
      if (entry[key] !== undefined) refuse(`${path}.${key} is for a ${kind} preference.`);
    }
  };
  if (hasValues) {
    const values = entry.values;
    if (!Array.isArray(values) || values.length === 0) {
      refuse(`${path}.values must list at least one string.`);
    }
    for (const value of values as unknown[]) {
      if (typeof value !== "string" || !VALUE.test(value)) {
        refuse(
          `${path}.values has ${shown(value)}: a value is 1 to 64 characters with no spaces, quotes or angle brackets.`,
        );
      }
      if (Object.is(value, "system")) {
        refuse(
          `${path}.values: "system" is not a value to list; set ${path}.system and it becomes a choice.`,
        );
      }
    }
    if (new Set(values as unknown[]).size !== (values as unknown[]).length) {
      refuse(`${path}.values lists a value twice.`);
    }
    only(["min", "max", "step"], "number");
    only(["pattern"], "string");
    return;
  }
  if (Object.is(entry.type, "number")) {
    for (const key of ["min", "max"]) {
      const value = entry[key];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        refuse(`${path}.${key} must be a number, not ${shown(value)}.`);
      }
    }
    if ((entry.min as number) >= (entry.max as number)) {
      refuse(`${path}.min must be below ${path}.max.`);
    }
    const step = entry.step;
    if (step !== undefined && (typeof step !== "number" || !Number.isFinite(step) || step <= 0)) {
      refuse(`${path}.step must be a positive number, not ${shown(step)}.`);
    }
    only(["pattern"], "string");
    return;
  }
  if (Object.is(entry.type, "string")) {
    const pattern = entry.pattern;
    if (!(pattern instanceof RegExp)) refuse(`${path}.pattern must be a RegExp, such as /[a-z]+/.`);
    if (/[gy]/.test(pattern.flags)) {
      refuse(
        `${path}.pattern cannot have the g or y flag: they make each test depend on the last.`,
      );
    }
    if (pattern.flags.includes("m")) {
      refuse(
        `${path}.pattern cannot have the m flag: the whole value must match, not one line of it.`,
      );
    }
    if (pattern.source.includes("<!--")) refuse(`${path}.pattern cannot contain "<!--".`);
    only(["min", "max", "step"], "number");
    return;
  }
  refuse(`${path}.type must be "number" or "string", not ${shown(entry.type)}.`);
}

function checkTarget(path: string, entry: Record<string, unknown>): void {
  const target = entry.target;
  if (target === undefined) return;
  if (typeof target === "string") {
    if (!ATTRIBUTE.test(target)) {
      refuse(
        `${path}.target must be an attribute name such as "data-theme", not ${shown(target)}.`,
      );
    }
    if (target.startsWith("on") || RESERVED_ATTRIBUTES.has(target)) {
      refuse(
        `${path}.target cannot be ${shown(target)}: use a data- attribute, { class } or { cssVar }.`,
      );
    }
    return;
  }
  if (!isPlainObject(target) || Object.keys(target).length !== 1) {
    refuse(`${path}.target must be an attribute name, { class: prefix } or { cssVar: "--name" }.`);
  }
  if ("class" in target) {
    if (typeof target.class !== "string" || !CLASS_PREFIX.test(target.class)) {
      refuse(`${path}.target.class must be a class prefix such as "theme-", or "".`);
    }
    if (entry.values === undefined) {
      refuse(`${path}.target { class } needs values: the classes it switches between.`);
    }
    return;
  }
  if ("cssVar" in target) {
    for (const value of (entry.values as unknown[] | undefined) ?? []) {
      if (typeof value === "string" && CSS_VAR_UNSAFE.test(value)) {
        refuse(
          `${path}.values has ${shown(value)}: a CSS variable value cannot hold /*, */, ;, {, } or a backslash.`,
        );
      }
    }
    if (typeof target.cssVar !== "string" || !CSS_VAR.test(target.cssVar)) {
      refuse(
        `${path}.target.cssVar must be a custom property such as "--size", not ${shown(target.cssVar)}.`,
      );
    }
    return;
  }
  refuse(`${path}.target must be an attribute name, { class: prefix } or { cssVar: "--name" }.`);
}

function checkApply(path: string, apply: unknown): void {
  if (apply === undefined) return;
  if (typeof apply !== "function") refuse(`${path}.apply must be a function (value, html) => ...`);
  const source = applySource(apply as (...args: never[]) => unknown);
  if (/<\/script|<!--/i.test(source)) {
    refuse(
      `${path}.apply cannot contain "</script" or "<!--": it is written into a script element.`,
    );
  }
  // A built server's config was checked by the build that made it, and the check needs the
  // parser, whose native binding neither the binary (PRD-152) nor the bundle can load.
  if (isBuiltServer()) return;
  const problem = selfContainedProblem(source, APPLY_GLOBALS);
  if (problem !== null) {
    refuse(
      `${path}.apply is not self-contained: ${problem}. It may use its parameters, its own variables and browser globals such as document and Math.`,
    );
  }
}

// The spec of one entry, read with the core reader, so the checks below test what the
// head script and the server will use.
function specOf(name: string, entry: Record<string, unknown>): PreferenceSpec {
  const spec = readPreferenceSpecs({ [name]: { ...entry, apply: undefined } })[0];
  if (spec === undefined) refuse(`preferences.${name} could not be read.`);
  return spec;
}

function checkValues(path: string, name: string, entry: Record<string, unknown>): void {
  const system = entry.system;
  if (system !== undefined) {
    if (!isPlainObject(system)) refuse(`${path}.system must be { query, match, else }.`);
    for (const key of Object.keys(system)) {
      if (!["query", "match", "else"].includes(key)) {
        refuse(`unknown key "${path}.system.${key}". Known keys: query, match, else.`);
      }
    }
    const query = system.query;
    if (typeof query !== "string" || !/^\s*\(.*\)\s*$/.test(query) || /[<{};]/.test(query)) {
      refuse(`${path}.system.query must be a media query such as "(prefers-color-scheme: dark)".`);
    }
  }
  const spec = specOf(name, entry);
  const fits = (value: unknown): boolean =>
    (typeof value === "string" || typeof value === "number") &&
    !Object.is(value, "system") &&
    Object.is(validPreference(spec, value), value);
  const allowed = allowedText(path, entry);
  if (isPlainObject(system)) {
    for (const key of ["match", "else"]) {
      if (!fits(system[key])) {
        refuse(`${path}.system.${key} must be ${allowed}, not ${shown(system[key])}.`);
      }
    }
  }
  if (!("default" in entry)) refuse(`${path}.default is required: a value, or "system".`);
  const value = entry.default;
  if (Object.is(value, "system")) {
    if (system === undefined) refuse(`${path}.default is "system" but ${path}.system is not set.`);
    return;
  }
  if (fits(value)) return;
  if (spec.pattern !== undefined && typeof value === "string") {
    refuse(`${path}.default must match ${path}.pattern, not ${shown(value)}.`);
  }
  refuse(`${path}.default must be ${allowed}, not ${shown(value)}.`);
}

// A regex quantifier: + or *, or {n,...} (a lone "{" is a literal).
function quantifierAt(source: string, at: number): boolean {
  const char = source[at];
  return (
    Object.is(char, "+") ||
    Object.is(char, "*") ||
    (Object.is(char, "{") && /^\{\d/.test(source.slice(at)))
  );
}

/**
 * Whether a pattern repeats a group that itself repeats or alternates, such as (a+)+ or
 * (a|a)*: the shapes that backtrack for a very long time on a crafted input. Any
 * alternation counts, as telling overlapping alternatives apart is beyond a quick check.
 */
export function hasNestedQuantifier(source: string): boolean {
  const groups: boolean[] = [];
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (Object.is(char, "\\")) {
      at++;
      continue;
    }
    if (Object.is(char, "[")) {
      for (at++; at < source.length && !Object.is(source[at], "]"); at++) {
        if (Object.is(source[at], "\\")) at++;
      }
      continue;
    }
    if (Object.is(char, "(")) {
      groups.push(false);
      continue;
    }
    if (Object.is(char, "|") && groups.length > 0) {
      groups[groups.length - 1] = true;
      continue;
    }
    if (Object.is(char, ")")) {
      const repeats = groups.pop() ?? false;
      if (repeats && quantifierAt(source, at + 1)) return true;
      if (repeats && groups.length > 0) groups[groups.length - 1] = true;
      continue;
    }
    if (quantifierAt(source, at) && groups.length > 0) groups[groups.length - 1] = true;
  }
  return false;
}

// Two preferences writing one attribute or variable would undo each other.
function targetKey(name: string, entry: Record<string, unknown>): string | undefined {
  const target = entry.target;
  if (target === undefined) return defaultAttributeFor(name);
  if (typeof target === "string") return target;
  if (isPlainObject(target) && typeof target.cssVar === "string") return target.cssVar;
  return undefined;
}

/** The `preferences` check the validator runs at load. */
export function checkPreferences(preferences: unknown): void {
  if (!isPlainObject(preferences)) {
    refuse(`preferences must be an object of named preferences, not ${shown(preferences)}.`);
  }
  let colorScheme: string | undefined;
  const targets = new Map<string, string>();
  for (const [name, entry] of Object.entries(preferences)) {
    if (!NAME.test(name)) {
      refuse(
        `preferences.${JSON.stringify(name)}: a name is a letter, then letters, digits, - or _ (it names the fast-pref-${name} cookie).`,
      );
    }
    const path = `preferences.${name}`;
    if (!isPlainObject(entry))
      refuse(`${path} must be an object such as { values: [...], default }.`);
    checkFields(path, entry);
    checkKind(path, entry);
    checkTarget(path, entry);
    checkValues(path, name, entry);
    checkApply(path, entry.apply);
    const key = targetKey(name, entry);
    const owner = key === undefined ? undefined : targets.get(key);
    if (key !== undefined && owner !== undefined) {
      refuse(`${path}.target writes "${key}", which ${owner} writes too.`);
    }
    if (key !== undefined) targets.set(key, path);
    if (entry.pattern instanceof RegExp && hasNestedQuantifier(entry.pattern.source)) {
      console.warn(
        `fast.config.ts: ${path}.pattern has nested quantifiers or a repeated alternation (${String(entry.pattern)}), which can take very long on a crafted cookie value. Stored values are capped at 256 characters; a pattern without a repeated repeat is safer.`,
      );
    }
    const query = (entry.system as { query?: string } | undefined)?.query;
    if (query !== undefined && colorSchemeOf(query) !== undefined) {
      if (colorScheme !== undefined) {
        refuse(
          `only one preference can follow prefers-color-scheme: ${colorScheme} and ${path} both do.`,
        );
      }
      colorScheme = path;
    }
  }
}

/** The block as `fast config` prints it: apply as its source, a pattern as /source/flags. */
export function preferencesForDisplay(preferences: unknown): unknown {
  if (!isPlainObject(preferences)) return preferences;
  return Object.fromEntries(
    Object.entries(preferences).map(([name, entry]) => {
      if (!isPlainObject(entry)) return [name, entry];
      const shownEntry: Record<string, unknown> = { ...entry };
      if (typeof entry.apply === "function") {
        shownEntry.apply = applySource(entry.apply as (...args: never[]) => unknown);
      }
      if (entry.pattern instanceof RegExp) shownEntry.pattern = String(entry.pattern);
      return [name, shownEntry];
    }),
  );
}
