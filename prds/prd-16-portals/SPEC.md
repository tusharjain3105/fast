# PRD-16: Portal Components

## Overview
Portals render component output into a different DOM node than their logical parent. Primary use case is modals, tooltips, dropdowns that need to escape overflow/z-index. Events bubble through the logical component tree, not the physical DOM tree.

## API Design

```tsx
// Portal to document.body (default)
<Portal>
  <Modal />
</Portal>

// Portal to a CSS selector
<Portal to="#modal-root">
  <Modal />
</Portal>

// Portal to a named PortalTarget
<Portal to="modals">
  <Modal />
</Portal>

// Named portal slot declared anywhere in the tree
<PortalTarget name="modals" />

// Logical event bubbling — events from Modal bubble to LogicalParent
function LogicalParent() {
  return (
    <div onClick={handleBubbledEvent}>
      <Portal><Modal /></Portal>
    </div>
  )
}
```

## Behaviour
- `<Portal>` renders its children into the target DOM node instead of its logical parent's DOM position
- Default target is `document.body` when no `to` prop is provided
- `to="selector"` resolves via `document.querySelector(selector)` at mount time
- `to="name"` resolves to the nearest matching `<PortalTarget name="name">` element in the live DOM
- Events from portaled content bubble through the logical component tree (via custom event re-dispatch) rather than the physical DOM tree
- SSR: portal content is rendered inline in the component's logical position with a `data-portal="name"` marker; hydration script moves it to the correct target
- Portaled DOM nodes are removed from the target when the source component unmounts

## Constraints
- `<Portal>` does not render a wrapper element at its logical position — only a comment anchor remains
- If the portal target does not exist in the DOM at mount time, `<Portal>` throws and is caught by the nearest `<ErrorBoundary>`
- Event re-dispatch for logical bubbling is synthetic — it does not reach elements outside the logical component tree
- Multiple `<Portal to="modals">` can target the same `<PortalTarget>` — content is appended in mount order

## Relationships
- JSX h() factory (PRD-04) places portaled content via `target.appendChild` rather than the current parent
- onMount/onUnmount lifecycle (PRD-06) triggers cleanup of portaled DOM nodes
- ErrorBoundary (PRD-05) catches missing-target errors from Portal
- SSR pipeline (PRD-11) handles portal inline rendering with data-portal markers for hydration
