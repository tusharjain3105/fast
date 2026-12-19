---
title: "Events, lifecycle and synthetic events"
---

# Events, lifecycle and synthetic events

How a handler in JSX becomes a listener, what runs at mount and unmount, and the nine higher-level events Fast adds.

## API

Ordinary DOM events are written as JSX props and need no import:

```tsx
<button onClick={handler}>Save</button>
<input onInput={(e, el) => (draft.value = el.value)} />
```

Every handler, ordinary, synthetic or non-bubbling, knows the element it is written on, in two forms:

```tsx
<input onInput={(event, el) => (draft.value = el.value)} />
<input onInput={function (event) { draft.value = this.value; }} />
```

- `this` is the element, as it is for a native listener. It only works in a `function`, since an arrow function has no `this` of its own.
- The element is also the last argument, so arrow functions get it too: `(event, el)`, `(value, el)` for `onValueChange` and `onDebouncedChange`, `(entry, el)` for `onVisible`, `onHidden` and `onResize`.
- `event.currentTarget` is the element while a delegated handler runs, not `document`.

Both are typed per tag: `el` is an `HTMLInputElement` on `<input>`, an `HTMLDivElement` on `<div>`. A handler that takes only the event keeps working unchanged.

Delegated events bubble as they do in the DOM. When nested elements both have `onClick`, the inner handler runs first, then the outer one, each with its own `el`. Call `event.stopPropagation()` or `event.stopImmediatePropagation()` to keep the outer ones from running:

```tsx
<div className="card" onClick={() => openCard()}>
  <button
    onClick={(event) => {
      event.stopPropagation();
      remove();
    }}
  >
    Delete
  </button>
</div>
```

Keeping an input and a signal in step needs no handler at all. Write `bind:value` or `bind:checked`; plain `value=` and `checked=` are always one way:

| Written                                  | Behaviour                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `bind:value={draft}`                     | two way: the input writes back to the signal, form field or store member |
| `value={draft}` or `value={draft.value}` | one way: the input follows the signal                                    |
| `value={draft.peek()}`                   | static                                                                   |

For a two way binding `h()` listens for `input` on text, number and textarea controls and `change` on checkboxes, radios and selects. A form field also gets `touched` set on input and on blur. The full control matrix is in [form](/docs/reactivity/form).

Lifecycle events, four of them:

```tsx
<div onMount={(el) => ...} onUnmount={() => ...} onRender={() => ...} onBeforeRender={() => boolean} />
```

Synthetic events, nine of them, also written as JSX props:

| Event               | Registrar                 | Fires when                                                 |
| ------------------- | ------------------------- | ---------------------------------------------------------- |
| `onValueChange`     | `registerValueChange`     | The element's value changes, normalised across input types |
| `onDebouncedChange` | `registerDebouncedChange` | Value changes, debounced                                   |
| `onDebouncedClick`  | `registerDebouncedClick`  | Click, debounced                                           |
| `onClickOutside`    | `registerClickOutside`    | A click lands outside the element                          |
| `onVisible`         | `registerVisible`         | The element enters the viewport                            |
| `onHidden`          | `registerHidden`          | The element leaves the viewport                            |
| `onResize`          | `registerResize`          | The element's box changes                                  |
| `onFocusWithin`     | `registerFocusWithin`     | Focus enters the element or a descendant                   |
| `onBlurWithin`      | `registerBlurWithin`      | Focus leaves the element and all descendants               |

The registrars are exported from `@fast/core` and `@fast/core/client` for direct use. In practice the compiler emits the calls for you from the JSX prop.

Lower-level exports, mostly used by the compiler and by tests:

```ts
(registerEvent,
  unregisterEvent,
  registerLifecycle,
  fireMountLifecycles,
  fireUnmountLifecycles,
  makeGuardedUpdate,
  normalizeEventName,
  LIFECYCLE_EVENTS,
  NON_BUBBLING_EVENTS,
  SYNTHETIC_EVENTS);
```

## Why

**Why handlers are ids, not inline attributes.** A server-rendered page cannot put a function in an attribute. Fast assigns each handler an id and emits `data-fast-ev` on the element, and hydration walks the document matching ids to the handler map. That is why hydration is sensitive to render order: the ids are allocated as the tree is built, so a client render that produces a different number of nodes than the server's shifts every id after the divergence. The [query key](/docs/reactivity/query) exists to prevent exactly that.

**Why lifecycle events are DOM props rather than an effect API.** Fine-grained frameworks do not have a render cycle to hang `useEffect` off, and components run once, so "after render" and "on mount" are the same moment for the component but not for each element. Attaching lifecycle to the element makes the timing unambiguous: `onMount` fires with the real element once it is in the document, which is when you can measure it, focus it, or hand it to a chart library.

`onBeforeRender` returns a boolean and can cancel, which is the one place in the framework where a lifecycle hook has a veto.

**Why `NON_BUBBLING_EVENTS` exists.** Fast delegates most listeners to a single document-level listener, which is why adding a thousand rows does not add a thousand listeners. `focus`, `blur`, `mouseenter`, `mouseleave` and the pointer equivalents do not bubble, so delegation cannot work for them and they are bound directly. The set is explicit rather than inferred because getting it wrong produces handlers that silently never fire.

**Why synthetic events.** Each of the nine is something most applications write by hand, usually slightly wrong. `onClickOutside` needs a document listener that is added on mount and removed on unmount, or it leaks. `onVisible` needs an `IntersectionObserver` that must be disconnected. `onResize` needs a `ResizeObserver`. Debounced handlers need their timer cleared on unmount. Making them props means the observer's lifetime is the element's lifetime, and the cleanup is the framework's problem.

## How to use

```tsx
<div onMount={(el) => el.querySelector("input")?.focus()}>
  <input />
</div>
```

```tsx
<div onClickOutside={() => (menuOpen.value = false)}>
  <Menu />
</div>
```

```tsx
<img onVisible={() => loadFullResolution()} src={placeholder} />
```

```tsx
<input onDebouncedChange={(value) => (term.value = value)} />
```

```tsx
<div className="menu" onClickOutside={(event, el) => (el.hidden = true)}>
  …
</div>
```

Two things to know. Handlers are not reactive: the function captured at mount is the one that runs, which is fine because it closes over signals that are themselves reactive. And event handler bodies should use `peek()` rather than `.value` when they read a signal they do not want to depend on, though in a handler this rarely matters since handlers are not tracked scopes.

## Compared with

|                                | Fast                                            | Next.js (React)                           | Astro                                                | TanStack Start |
| ------------------------------ | ----------------------------------------------- | ----------------------------------------- | ---------------------------------------------------- | -------------- |
| Handler binding                | Delegated by id, bound at hydration             | Delegated by React's synthetic system     | Native `addEventListener`, or the island's framework | Same as React  |
| Mount hook                     | `onMount` on the element                        | `useEffect(fn, [])`                       | Island framework's own                               | React's own    |
| Cleanup                        | `onUnmount`, and automatic for synthetic events | Return a function from `useEffect`        | Manual                                               | Same as React  |
| Click outside, visible, resize | Built in                                        | A library, or hand-rolled with hooks      | Hand-rolled                                          | A library      |
| Debounced handlers             | Built in                                        | A library, or `useMemo` around a debounce | Hand-rolled                                          | A library      |

React's synthetic event system and Fast's delegation solve the same problem and land in a similar place. The difference is what sits above it: React gives you `useEffect` and leaves `IntersectionObserver` to userland, which is why every React codebase has its own `useOnClickOutside` and `useIntersectionObserver`. Fast promotes nine of those into the framework, which is less flexible and considerably less code.

`useEffect` is more general than `onMount`. It re-runs when its dependencies change, and Fast has no equivalent, because there is no re-render to hang it on. If you need "run this whenever `x` changes", the Fast answer is `compute()` for a derived value or a manual `x.subscribe(...)` for a side effect, and the subscription's disposer belongs in `onUnmount`.

Astro's model has no equivalent because a `.astro` component produces static HTML; event handling lives entirely inside islands and is whatever that framework provides.

## Examples

Autofocus and measure on mount:

```tsx
<textarea
  onMount={(el) => {
    el.focus();
    el.style.height = `${el.scrollHeight}px`;
  }}
/>
```

A dropdown that closes on outside click, with no listener to clean up:

```tsx
function Dropdown() {
  const open = state(false);
  return (
    <div onClickOutside={() => (open.value = false)}>
      <button onClick={() => (open.value = !open.value)}>Menu</button>
      <Show when={open}>
        <ul className="menu">…</ul>
      </Show>
    </div>
  );
}
```

Infinite scroll with a sentinel:

```tsx
<For each={riffs}>{(r) => <RiffCard key={r.id} riff={r} />}</For>
<div onVisible={() => feed.refetch()} className="sentinel" />
```

A manual subscription whose disposer is tied to the element:

```tsx
function Clock() {
  let stop: (() => void) | undefined;
  return (
    <span
      onMount={() => {
        stop = theme.subscribe(applyTheme);
      }}
      onUnmount={() => stop?.()}
    />
  );
}
```

Cancelling a render with `onBeforeRender`:

```tsx
<div onBeforeRender={() => document.visibilityState === "visible"} />
```
