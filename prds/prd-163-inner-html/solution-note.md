# PRD-163 solution note

## Task 1: the innerHTML prop, done 2026-11-22

Commits `472dd785`, `b64b5a01`, after one review.

### What shipped

- `TrustedHtml` (a frozen object branded with `Symbol.for("fast.trustedHtml")`) and `trustedHtml()`
  from `@fast/core`. `innerHTML` is typed on HTML elements as `TrustedHtml` or a reactive of it; a plain
  string, children with `innerHTML`, and any `bind:` with `innerHTML` are type or dev errors. In
  production a plain string inserts nothing, `innerHTML` wins over children, a binding wins over
  `innerHTML`, and a void element ignores it.
- Server, static and compiled-template rendering write the HTML verbatim with a `data-fast-html`
  attribute; the client sets it on creation; hydration adopts it untouched (node identity kept), and a
  reactive value rewrites it once per change through the guarded update path.
- Isolation: hydration, event and prop lookups, control-flow and outlet comment walkers, PPR holes,
  `<Dynamic>` and portals never match anything inside a `[data-fast-html]` subtree; Fast's marker
  comments inside trusted HTML are neutralised at render (a space after `<!--`), so server-side scans
  cannot match them. The presence check runs once per root per hydration pass.

### Decided

PM, not asked (task 1 review): neutralise marker comments rather than reject them; balanced markup is
the developer's promise for `trustedHtml()` (documented in task 3; `sanitizeHtml` guarantees it);
a binding wins over `innerHTML` in production.

### What running it found

- `TrustedHtml` does not survive JSON: from a loader or rpc it arrives as a plain object; dev says to
  return the string and wrap it where it renders.
- Unbalanced trusted HTML can close its element early and leave markup outside the skip region.
