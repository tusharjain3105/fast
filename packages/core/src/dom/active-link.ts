// Active links (PRD-133). An internal <a> whose href path is the current page gets
// aria-current="page", and an `activeClass` joins its class list while it matches.
//
// Both become reactive props before h() renders the element, so the server render,
// hydration and a client render all take their usual path for a reactive attribute:
// the server writes the current value, hydration subscribes, navigation updates it.

import { compute } from "../reactivity/compute";
import { _isDev } from "../reactivity/env";
import { url } from "../router/url";

let ariaCurrentEnabled = true;

/**
 * Turns automatic `aria-current="page"` on or off; fast.config.ts `routes.ariaCurrent`.
 * The server and the client entry both call it, so their markup agrees.
 */
export function setAriaCurrent(enabled: boolean): void {
  ariaCurrentEnabled = enabled;
}

type Reactive = { readonly value: unknown; subscribe(cb: (v: unknown) => void): () => void };

function isReactive(v: unknown): v is Reactive {
  return (
    v !== null &&
    typeof v === "object" &&
    "value" in v &&
    typeof (v as Record<string, unknown>).subscribe === "function"
  );
}

// Reading through every layer inside a compute tracks each of them.
function current(v: unknown): unknown {
  let value = v;
  while (isReactive(value)) value = value.value;
  return value;
}

/** The path an internal href points at, without query or hash; null for any other href. */
export function internalPath(href: unknown): string | null {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return null;
  const end = href.search(/[?#]/);
  return end === -1 ? href : href.slice(0, end);
}

function isActive(href: unknown): boolean {
  const path = internalPath(current(href));
  return path !== null && path === url.pathname;
}

function classPart(value: unknown): string {
  const resolved = current(value);
  if (resolved === null || resolved === undefined || resolved === false) return "";
  return String(resolved);
}

let warnedDataActive = false;

// data-active used to name a class to apply on the active link. It is a plain
// attribute now, so a class name there silently stops working without this.
function hintOldDataActive(props: Record<string, unknown>): void {
  if (warnedDataActive || !_isDev()) return;
  const value = current(props["data-active"]);
  if (typeof value !== "string" || value === "true" || value === "false") return;
  warnedDataActive = true;
  console.warn(
    `[fast] <a href="${String(current(props.href))}" data-active="${value}">: data-active is a plain ` +
      `attribute now and no longer applies a class. Write activeClass="${value}" for that, or style ` +
      `[aria-current="page"], which Fast sets on the link to the current page.`,
  );
}

/**
 * An <a>'s props with active-link marking applied: `activeClass` folded into the class
 * list, and `aria-current` added unless the link sets its own or the config turns it off.
 * Returns the props unchanged for an external link or one with nothing to mark.
 */
export function activeLinkProps(props: Record<string, unknown>): Record<string, unknown> {
  if ("data-active" in props) hintOldDataActive(props);
  const hasActiveClass = "activeClass" in props;
  const { activeClass, ...rest } = props;
  if (internalPath(current(props.href)) === null) return hasActiveClass ? rest : props;

  const markAria = ariaCurrentEnabled && !("aria-current" in props);
  if (!markAria && !hasActiveClass) return props;
  const href = props.href;
  if (markAria) {
    rest["aria-current"] = compute(() => (isActive(href) ? "page" : null));
  }
  if (hasActiveClass) {
    const { class: classValue, className: classNameValue } = rest;
    delete rest.class;
    rest.className = compute(() =>
      [
        classPart(classValue),
        classPart(classNameValue),
        isActive(href) ? classPart(activeClass) : "",
      ]
        .filter((part) => part !== "")
        .join(" "),
    );
  }
  return rest;
}
