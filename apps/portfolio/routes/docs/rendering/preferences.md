---
title: "Preferences"
---

# Preferences

A visitor's theme, density or font size is right on the first paint, in every render
mode, under the strict CSP. You declare each preference in `fast.config.ts`; Fast stores
the choice in a cookie, applies it to `<html>` from a small script it puts first in
`<head>`, and gives you `preference(name)` to read and change it.

## API

```ts
// fast.config.ts
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  preferences: {
    theme: {
      values: ["light", "dark"],
      default: "system",
      system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
    },
    fontScale: {
      type: "number",
      min: 0.8,
      max: 1.6,
      step: 0.05,
      default: 1,
      target: { cssVar: "--font-scale" },
    },
    accent: { type: "string", pattern: /#[0-9a-f]{6}/, default: "#336699" },
    density: {
      values: ["comfortable", "compact"],
      default: "comfortable",
      target: { class: "density-" },
      apply: (value, html) =>
        html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px"),
    },
  },
});
```

Each preference is one of three kinds:

| Field                                  | Meaning                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `values`                               | A closed list of strings. No spaces, quotes or angle brackets; at most 64 characters each.                                                                                                                                                                                              |
| `type: "number"`, `min`, `max`, `step` | A number in the range, on the step when `step` is set.                                                                                                                                                                                                                                  |
| `type: "string"`, `pattern`            | A string the whole of which matches `pattern` (a `RegExp`, without the `g` or `y` flag), at most 256 characters.                                                                                                                                                                        |
| `default`                              | The value before the visitor chooses one, or `"system"`.                                                                                                                                                                                                                                |
| `system`                               | `{ query, match, else }`: makes `"system"` a choice that follows the media query. Required when `default` is `"system"`.                                                                                                                                                                |
| `target`                               | Where the value goes on `<html>`. A string is an attribute name; `{ class: prefix }` switches between `prefix + value` classes (a `values` preference only); `{ cssVar: "--name" }` sets a custom property. Default: `data-<name>`, kebab-cased (`fontScale` writes `data-font-scale`). |
| `apply`                                | `(value, html) => void`, run in the head script after the target is set. See the rules below.                                                                                                                                                                                           |

```ts
// a component
import { preference } from "@fast/core";

const theme = preference("theme");
theme.value; // "light" | "dark" | "system": the stored choice
theme.applied; // "light" | "dark": "system" resolved through its media query, live
theme.value = theme.applied === "dark" ? "light" : "dark";
```

| Member                      | Type                                                      | What it does                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.value`                    | the declared values, plus `"system"` when `system` is set | The choice. Reading it tracks it. Writing validates, applies to `<html>`, stores the cookie and tells the other open tabs. A value the config does not allow throws. |
| `.applied`                  | the declared values                                       | Read only. `.value`, with `"system"` resolved through the media query, and updated when the OS setting changes. On the server, `"system"` is the `else` value.       |
| `.peek()`, `.subscribe(cb)` |                                                           | As on `state()`.                                                                                                                                                     |

`preference(name)` is typed from your config: `fast dev` and `fast build` register the type
of `fast.config.ts` in `.fast/routes.d.ts`, so an undeclared name or a value outside the
list is a type error. Write the config with `defineConfig` to keep the literal values.

Every `preferences.` key is checked when `fast dev`, `fast build` or `fast start` loads the
file, with the key path in the message: an unknown field, a default the preference does not
allow, two preferences writing the same attribute or variable, an `apply` that is not
self-contained. A pattern with nested quantifiers such as `(a+)+`, or an alternation in a
repeated group such as `(a|b)*`, loads with a warning.
`fast config` prints the block, with `apply` as its source. The row is in the
[fast.config.ts reference](/docs/tooling/config#api).

## Why

A static page is one HTML file for everyone, so it cannot know a visitor's theme. Applied
after hydration, the choice arrives late and the default flashes first. The usual fix is an
inline `<head>` script, and a strict CSP blocks any inline script an app writes. Fast writes
this one itself: its bytes depend on the config alone, so it is hashed on `static`, `isr`
and `ppr` pages and carries the response's nonce on `ssr` pages, like every inline block
Fast emits ([security headers and CSP](/docs/server/security-headers)). Nothing is added
to the policy.

The choice lives in a cookie rather than `localStorage` so the server can read it: an `ssr`
page arrives with the attributes already on `<html>`, which holds with JavaScript off. A
cached page stays one document for everyone, with no `Vary: Cookie`.

## How to use

**Style from the target, never from text.** Write CSS against the attribute, class or
variable, so the right styles apply before any JavaScript runs:

```css
:root {
  --bg: #fff;
  --fg: #111;
}
:root[data-theme="dark"] {
  --bg: #000;
  --fg: #eee;
}

/* No choice yet and JavaScript off: follow the OS. The head script sets data-theme
   as soon as it runs, so this only matters without it. */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
    --bg: #000;
    --fg: #eee;
  }
}

body {
  background: var(--bg);
  color: var(--fg);
  font-size: calc(1rem * var(--font-scale, 1));
}
```

Text that depends on a preference (a "Dark" label) renders the default on a cached page and
updates right after hydration; an attribute selector never flashes.

**Colour scheme.** When a preference's `system.query` is `(prefers-color-scheme: dark)` or
`(prefers-color-scheme: light)`, Fast also writes `<meta name="color-scheme" content="light dark">`
and sets the `color-scheme` property on `<html>` to match the applied value, so form
controls, scrollbars and the canvas follow the choice too. Only one preference may follow
`prefers-color-scheme`.

**`apply` rules.** Its source is copied into the head script, so it runs alone, before any
module loads:

- It may use its parameters, its own variables, and the browser's globals: `Math`, `JSON`,
  `String`, `Number`, `document`, `window`, `matchMedia`, `getComputedStyle`, `CSS`,
  `navigator`, `console` and the other built-ins. It must be self-contained: no imports, no
  variables from `fast.config.ts`, no `this`.
- A check at load refuses the usual ways to build code from strings, load or send
  anything, or write markup: `eval`, `Function`, `constructor`, `setTimeout`,
  `setInterval`, `fetch`, `XMLHttpRequest`, `write`, `writeln`, `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `createElement`, `srcdoc`, `getOwnPropertyDescriptor`,
  `defineProperty`, `__proto__` and `prototype`, and any computed key but a number
  (`list[0]`). It is a guard against mistakes in your own code, not a sandbox: `apply` is
  code you wrote, and it runs with the page's full rights.
- It cannot be `async` or a generator, and cannot contain `</script` or `<!--`.
- It receives a value that has already passed validation, and `<html>`. It runs after the
  target is set, in the browser only; an `ssr` page's server-written attributes do not
  include it.

**Cookie format.** One cookie per preference: `fast-pref-<name>=<value>`, URL-encoded,
`Path=/`, `SameSite=Lax`, one year, `Secure` on https. It is not `HttpOnly`, because the head
script reads it; this is by design, and the reason a preference must never hold a secret.

**Security.** A cookie is input anyone can edit. The head script and the server apply only
values that pass the declared list, range and step, or pattern; anything else is ignored and
the default applies, as it does for a deleted cookie. A CSS variable's value cannot hold
`/*`, `*/`, `;`, `{`, `}`, a backslash, a quote or a parenthesis. A cookie name sent twice
(two paths) reads as the first, the most specific path, in the script and on the server alike. The script uses only `setAttribute`, `classList`
and `style.setProperty`: no `innerHTML`, no `eval`.

**Other tabs.** A write reaches every other open tab of the site whose page has called
`preference(name)`; that call starts the listening. A tab whose page never calls it picks
the choice up from the cookie on its next load.

**Without the head script.** Fast's bare error pages (a 404 or 500 Fast answers itself) do
not carry the script, so they show the defaults. If a policy or an extension blocks the
script, `preference(name)` starts from the configured default, read from the script tag's
`data-fast-prefs` attribute; a write still stores the cookie, which the next page load
validates and applies.

**Size.** The script carries only the code the declared kinds need. It is under 1 KB for a
theme, plus about 250 bytes for each further preference (an `apply` adds its own source),
and runs in well under a millisecond.

**Off switch.** Preferences are opt-in: without a `preferences` block, Fast emits no script,
no meta and no attributes.

**Beyond attributes.** A preference changes `<html>`: attributes, classes and CSS variables.
Content that differs per visitor beyond that is persisted state, PRD-140 (coming soon).

## Compared with

|                                    | Fast                                  | Next.js                                                              | Astro                                 | TanStack Start                        |
| ---------------------------------- | ------------------------------------- | -------------------------------------------------------------------- | ------------------------------------- | ------------------------------------- |
| First paint right on a static page | Yes, a hashed head script Fast writes | With `next-themes` or a hand-written inline script                   | A hand-written `is:inline` script     | A hand-written inline script          |
| Works under a strict CSP           | Yes, hash or nonce, no new source     | A nonce you wire through middleware, which renders pages per request | A hash or nonce you add to the policy | A hash or nonce you add to the policy |
| Server reads the choice            | Yes, the cookie, on `ssr` pages       | With a cookie you write                                              | With a cookie you write               | With a cookie you write               |
| Typed from config                  | Yes                                   | No                                                                   | No                                    | No                                    |
| Validation of a tampered value     | Yes, server and script                | Yours to write                                                       | Yours to write                        | Yours to write                        |

## Examples

A theme toggle that works on the first click from `"system"`:

```tsx
import { preference } from "@fast/core";

export function ThemeToggle(): Node {
  const theme = preference("theme");
  return (
    <button onClick={() => (theme.value = theme.applied === "dark" ? "light" : "dark")}>
      {theme.applied === "dark" ? "Light mode" : "Dark mode"}
    </button>
  );
}
```

A "follow the system" option:

```tsx
const theme = preference("theme");
<select
  value={theme.value}
  onChange={(event) => (theme.value = event.currentTarget.value as "light" | "dark" | "system")}
>
  <option value="system">System</option>
  <option value="light">Light</option>
  <option value="dark">Dark</option>
</select>;
```

A font-size slider over a number preference:

```tsx
const scale = preference("fontScale");
<input
  type="range"
  min="0.8"
  max="1.6"
  step="0.05"
  value={scale.value}
  onInput={(event) => (scale.value = Number(event.currentTarget.value))}
/>;
```
