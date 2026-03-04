# PRD-07: Synthetic Events

## Overview
Framework-provided synthetic event handlers that wrap native browser APIs (`IntersectionObserver`, `ResizeObserver`, etc.) and common interaction patterns (debounce, value diffing, click outside). These are delegatable where possible and observer-backed where required.

## API Design

```tsx
// Value diffing
<input onValueChange={handleChange} />

// Debounced input with modifier syntax
<input onDebouncedChange:300={handleChange} />

// Click outside
<div onClickOutside={handleClose} />

// Intersection / Resize observers
<img onVisible={lazyLoad} onHidden={pauseVideo} />
<div onResize={handleResize} />

// Focus within subtree
<form onFocusWithin={highlight} onBlurWithin={unhighlight} />
```

## Behaviour
- `onValueChange` fires on the native `input` event but only when `element.value !== previousValue`; skips if value unchanged
- `onDebouncedChange:300` — the `:300` modifier is parsed by the compiler as the delay in ms; handler fires after typing stops for the given delay
- `onClickOutside` — attaches a `click` listener at document root; fires handler if `event.target` is not inside the element's subtree
- `onVisible`/`onHidden` — backed by a shared `IntersectionObserver` instance per threshold; multiple elements share one observer for performance
- `onResize` — backed by `ResizeObserver` per element; fires with `ResizeObserverEntry`
- `onFocusWithin`/`onBlurWithin` — fires when focus enters or leaves the element's subtree, using `focusin`/`focusout` bubbling + `relatedTarget` check

## Constraints
- Modifier syntax (`onDebouncedChange:300`) is parsed by the compiler; invalid modifiers are compile errors
- Observer-backed events create their observer lazily on first use and disconnect on element `onUnmount`
- `onClickOutside` uses capture phase to fire before the element's own click handlers
- All synthetic events clean up their native listeners and observers when the element unmounts

## Relationships
- DOM Event System (PRD-06) provides the delegation infrastructure reused by `onValueChange` and `onClickOutside`
- Lifecycle `onUnmount` (PRD-06) triggers cleanup of observer-backed events
- JSX compiler (PRD-04) parses modifier syntax and passes delay value as a prop to the synthetic handler registration
