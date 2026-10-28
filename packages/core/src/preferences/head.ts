// PRD-144: the inline script Fast puts first in <head> when fast.config.ts declares
// preferences. Its bytes depend on the config alone, so a cached page's CSP hash holds
// for every visitor; it reads the preference cookies, keeps only values the config
// allows, and applies them to <html> with setAttribute, classList and style.setProperty
// before the body paints. On ssr pages the server writes the same attributes first.

import { escapeAttr } from "../dom/escape";
import {
  CSS_VAR_UNSAFE,
  NUMBER_TEXT,
  PREFERENCE_FALLBACK_ATTRIBUTE,
  type PreferenceFallback,
  type PreferenceSpec,
  resolvedPreference,
  validPreference,
} from "./spec";

function literal(value: unknown): string {
  // `<` escaped: a value can never close the script element it is written into.
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

// One object per preference, keyed by name, with one-letter fields the script reads:
// d default, v values, r [min, max, step], p pattern, q/m/e system query and the value for
// each outcome, a attribute, k class prefix, s CSS variable, c colour schemes for the
// query's two outcomes, f apply.
function entryOf(spec: PreferenceSpec): string {
  const fields = [`d:${literal(spec.default)}`];
  if (spec.values !== undefined) fields.push(`v:${literal(spec.values)}`);
  if (spec.range !== undefined) {
    const { min, max, step } = spec.range;
    fields.push(`r:${literal(step === undefined ? [min, max] : [min, max, step])}`);
  }
  // Full-matched, as the server matches it. RegExp.source escapes every "/", so the
  // literal cannot end early or hold "</".
  if (spec.pattern !== undefined) {
    fields.push(`p:/^(?:${spec.pattern.source})$/${spec.pattern.flags}`);
  }
  if (spec.system !== undefined) {
    fields.push(
      `q:${literal(spec.system.query)}`,
      `m:${literal(spec.system.match)}`,
      `e:${literal(spec.system.else)}`,
    );
  }
  const target = spec.target;
  if ("attribute" in target) fields.push(`a:${literal(target.attribute)}`);
  else if ("classPrefix" in target) fields.push(`k:${literal(target.classPrefix)}`);
  else fields.push(`s:${literal(target.cssVar)}`);
  if (spec.colorScheme !== undefined) {
    fields.push(`c:${literal([spec.colorScheme.match, spec.colorScheme.else])}`);
  }
  if (spec.apply !== undefined) fields.push(`f:${spec.apply}`);
  return `${literal(spec.name)}:{${fields.join(",")}}`;
}

// The code for the kinds present, in order: each guarded by its test but the last.
function chain(parts: [present: boolean, test: string, code: string][], separator = ""): string {
  const present = parts.filter(([has]) => has);
  return present
    .map(([, test, code], index) => (index === present.length - 1 ? code : `if(${test})${code}`))
    .join(separator);
}

/**
 * The head script's text, with only the code the declared preferences need. g reads a
 * preference's cookie, v keeps a value only when the config allows it, a applies a choice
 * to <html> and records it in C; window.__fastPrefs is what preference() calls.
 */
export function preferenceScript(specs: readonly PreferenceSpec[]): string {
  const has = (test: (spec: PreferenceSpec) => boolean): boolean => specs.some(test);
  const system = has((spec) => spec.system !== undefined);
  const list = has((spec) => spec.values !== undefined);
  const number = has((spec) => spec.range !== undefined);
  const string = has((spec) => spec.pattern !== undefined);
  const attribute = has((spec) => "attribute" in spec.target);
  const classes = has((spec) => "classPrefix" in spec.target);
  const cssVar = has((spec) => "cssVar" in spec.target);
  const scheme = has((spec) => spec.colorScheme !== undefined);
  const apply = has((spec) => spec.apply !== undefined);
  // Only a string preference can hold text a CSS variable must not take: listed values
  // are checked at load.
  const stringVar = has((spec) => spec.pattern !== undefined && "cssVar" in spec.target);

  const validate = chain([
    [list, "s.v", "return s.v.indexOf(x)<0?u:x;"],
    [
      number,
      "s.r",
      `{var r=s.r,t;if(typeof x=="string")x=/${NUMBER_TEXT.source}/.test(x)?+x:u;` +
        `return x>=r[0]&&x<=r[1]&&!(r[2]&&Math.abs((t=(x-r[0])/r[2])-Math.round(t))>1e-6)?x:u}`,
    ],
    [
      string,
      "s.p",
      `return typeof x=="string"&&x.length<257&&s.p.test(x)` +
        `${stringVar ? `&&!(s.s&&/${CSS_VAR_UNSAFE.source}/.test(x))` : ""}?x:u`,
    ],
  ]);
  const target = chain(
    [
      [attribute, "s.a", "h.setAttribute(s.a,y);"],
      [
        classes,
        `"k"in s`,
        "{for(i=0;i<s.v.length;i++)h.classList.remove(s.k+s.v[i]);h.classList.add(s.k+y)}",
      ],
      [cssVar, "s.s", "h.style.setProperty(s.s,y);"],
    ],
    "else ",
  );
  return (
    `(function(){var h=document.documentElement,o={}.hasOwnProperty,u,C={},P={${specs.map(entryOf).join(",")}};` +
    `function v(s,x){${system ? `if(x==="system"&&s.q)return x;` : ""}${validate}}` +
    `function g(s,n){var x=("; "+document.cookie).split("; fast-pref-"+n+"=")[1];` +
    `if(x)try{x=decodeURIComponent(x.split(";")[0])}catch(e){x=u}x=v(s,x);return x===u?s.d:x}` +
    `function a(n,x){var s=P[n],y=x${classes ? ",i" : ""};C[n]=x;` +
    (system ? `if(x==="system")y=matchMedia(s.q).matches?s.m:s.e;` : "") +
    target +
    (scheme ? `if(s.c)h.style.setProperty("color-scheme",y===s.m?s.c[0]:y===s.e?s.c[1]:"");` : "") +
    (apply ? "if(s.f)s.f(y,h)" : "") +
    `}function i(n){var s=P[n];a(n,g(s,n));` +
    (system
      ? `s.q&&matchMedia(s.q).addEventListener("change",function(){C[n]==="system"&&a(n,C[n])})`
      : "") +
    `}for(var n in P)i(n);` +
    `window.__fastPrefs={c:C,p:P,s:function(n,x){if(!o.call(P,n)||(x=v(P[n],x))===u)return!1;a(n,x);return!0},` +
    `r:function(n){o.call(P,n)&&a(n,g(P[n],n))}}})()`
  );
}

function fallbackOf(specs: readonly PreferenceSpec[]): string {
  const entries: Record<string, PreferenceFallback> = {};
  for (const spec of specs) {
    const system = spec.system;
    entries[spec.name] =
      system === undefined
        ? { d: spec.default }
        : { d: spec.default, q: system.query, m: system.match, e: system.else };
  }
  // No "<" or ">": the inline-source sealing reads a tag up to its first ">".
  return escapeAttr(JSON.stringify(entries).replace(/</g, "\\u003c").replace(/>/g, "\\u003e"));
}

/**
 * The tags that go first in <head>: `<meta name="color-scheme">` when a preference follows
 * `prefers-color-scheme`, then the script, marked with `mark` (Fast's inline mark) so it is
 * hashed on cached pages and nonced on ssr pages. Its attribute holds the defaults, which a
 * CSP hash does not cover. Empty without preferences.
 */
export function preferenceHead(specs: readonly PreferenceSpec[], mark: string): string {
  if (specs.length === 0) return "";
  const meta = specs.some((spec) => spec.colorScheme !== undefined)
    ? `<meta name="color-scheme" content="light dark">`
    : "";
  const fallback = ` ${PREFERENCE_FALLBACK_ATTRIBUTE}="${fallbackOf(specs)}"`;
  return `${meta}<script${fallback}${mark}>${preferenceScript(specs)}</script>`;
}

export interface HtmlAttributeOptions {
  /** False when the CSP blocks style attributes: the head script sets the variables instead. */
  styleAttributes: boolean;
}

/**
 * What an ssr page's `<html>` carries for the request's cookies: each valid choice, or the
 * default, applied as the head script would. A "system" choice is left to the script, which
 * can read the media query; `apply` runs only in the browser.
 */
export function preferenceHtmlAttributes(
  specs: readonly PreferenceSpec[],
  cookies: Readonly<Record<string, string | undefined>>,
  options: HtmlAttributeOptions,
): string {
  const attributes: string[] = [];
  const classes: string[] = [];
  const styles: string[] = [];
  for (const spec of specs) {
    const choice = validPreference(spec, cookies[spec.cookie]) ?? spec.default;
    if (Object.is(choice, "system") && spec.system !== undefined) continue;
    const value = String(resolvedPreference(spec, choice, () => false));
    const target = spec.target;
    if ("attribute" in target) attributes.push(` ${target.attribute}="${escapeAttr(value)}"`);
    else if ("classPrefix" in target) classes.push(`${target.classPrefix}${value}`);
    // A declaration break would add a property of its own; the script's setProperty cannot.
    else if (!/[;{}]/.test(value)) styles.push(`${target.cssVar}:${value}`);
    if (spec.colorScheme !== undefined) {
      const scheme = Object.is(choice, spec.system?.match)
        ? spec.colorScheme.match
        : Object.is(choice, spec.system?.else)
          ? spec.colorScheme.else
          : undefined;
      if (scheme !== undefined) styles.push(`color-scheme:${scheme}`);
    }
  }
  if (classes.length > 0) attributes.push(` class="${escapeAttr(classes.join(" "))}"`);
  if (styles.length > 0 && options.styleAttributes) {
    attributes.push(` style="${escapeAttr(styles.join(";"))}"`);
  }
  return attributes.join("");
}
