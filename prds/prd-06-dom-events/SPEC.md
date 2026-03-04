# PRD-06: DOM Event System

## Overview
Unified event handler syntax for all event types. Internally uses two dispatch tracks: root-level delegation for DOM events, and scheduler attachment for lifecycle events. Compiler differentiates at build time. Supports both camelCase (`onClick`) and native casing (`onclick`).

## API Design

```tsx
// DOM events — delegated at document root
<button onClick={handleClick}>Click me</button>
<input onInput={handleInput} />

// Lifecycle events — scheduler-attached, not delegated
<div onMount={() => console.log('mounted')} />
<div onUnmount={() => console.log('unmounted')} />

// Update cycle events
<div onRender={() => {}} onBeforeRender={() => false} />
```

## Behaviour
- A single `addEventListener` per event type is registered at `document` root (delegation)
- On event fire, the delegation map walks `event.composedPath()` to find the element with a registered handler
- camelCase prop names (`onClick`) are normalised to lowercase (`click`) for the delegation map key
- `onMount` fires after the element's DOM node is inserted into the live document
- `onUnmount` fires before the element's DOM node is removed from the live document
- `onRender` fires during the reactive scheduler update cycle after DOM has been patched
- `onBeforeRender` fires before the DOM patch; returning `false` cancels the scheduled update for that element

## Constraints
- Delegation only applies to bubbling events — non-bubbling events (e.g., `focus`, `blur`) are attached directly to elements
- Lifecycle events are never delegated — they are attached to the reactive scheduler, not the DOM event system
- `onMount`/`onUnmount` on a component root element fire in bottom-up order (children before parents)
- Event handlers must be functions; passing non-function values to event props is a compile-time or runtime error

## Relationships
- JSX compiler (PRD-04) converts event props to delegation registration calls at build time
- Synthetic Events (PRD-07) build on top of the delegation infrastructure defined here
- Control flow components (PRD-05) invoke `onMount`/`onUnmount` when mounting/unmounting children
- The reactive scheduler (established in PRD-01/PRD-03) drives `onRender` and `onBeforeRender`
