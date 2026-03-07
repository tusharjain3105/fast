# PRD-39: Dev Server Render Mode Dispatch

## Problem
The dev server routes every request through `renderToString`, regardless of what rendering mode a page intends. As a result:
- **Static** pages re-evaluate the module (and module-scope timestamps) on every request because `?update=${Date.now()}` cache-busts each import.
- **PPR** pages never enter shell/holes mode — `<Dynamic>` renders its children directly (no skeleton, no hole patching).

Pages cannot be developed or demonstrated with their actual production rendering behaviour.

## Solution
Introduce a `renderMode` page export convention and a `renderForMode()` dispatch function that each mode routes to the correct render path.

### `renderMode` page export
A page file may export:
```ts
export const renderMode = "static"; // | "ppr" | "ssr"
```
The dev server reads this at request time. Unset defaults to `"ssr"`.

### `renderForMode(factory, mode, cache, cacheKey)`
Extracted into `packages/cli/src/render-modes.ts`. Returns `{ content: string, fromCache: boolean }`.

| Mode | Behaviour |
|------|-----------|
| `"static"` | Check `staticCache.get(cacheKey)`. On miss: call `renderToString`, store result. On hit: return cached HTML. |
| `"ppr"` | Call `renderPPRShell` → call `renderPPRHoles` → embed an inline `<script>` that patches `[data-dynamic-id]` elements with the holes JSON. |
| `"ssr"` | Call `renderToString` on every request — no cache. |

### Dev server integration
- One `Map<string, string>` (`_staticCache`) created per dev server instance.
- After importing a page module, read `module.renderMode` and call `renderForMode`.
- On HMR file change: `_staticCache.clear()` to ensure fresh static re-renders after edits.

### PPR inline patch script
```html
<script>(function(){
  var holes={"d0":"<p>content</p>"};
  var root=document.getElementById("root");
  if(!root)return;
  var marked=root.querySelectorAll("[data-dynamic-id]");
  for(var i=0;i<marked.length;i++){
    var id=marked[i].getAttribute("data-dynamic-id");
    if(id&&holes[id]!==undefined)marked[i].innerHTML=holes[id];
  }
})();</script>
```
No client import needed — patching happens synchronously before the SPA boots.

## Test file
`packages/cli/tests/render-modes.test.ts`
Uses `h()` and `Dynamic` directly (no JSX). Tests `renderForMode` in isolation.

## Files changed
- `packages/cli/src/render-modes.ts` — new
- `packages/cli/tests/render-modes.test.ts` — new
- `packages/cli/src/index.ts` — integrate `renderForMode`, add `_staticCache`
- `apps/rendering-playground/pages/rendering/static/page.tsx` — add `export const renderMode = "static"`
- `apps/rendering-playground/pages/rendering/ppr/page.tsx` — add `export const renderMode = "ppr"`
