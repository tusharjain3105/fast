// Fast JSX runtime — used when TypeScript's `jsxImportSource` is set to "@fast/core".
// TypeScript's react-jsx transform compiles:
//   <div>hello</div>            → jsx('div', { children: 'hello' })
//   <div>a{s.value}b</div>      → jsxs('div', { children: ['a', compute(() => s.value), 'b'] })
//
// After our compiler transform (PRD-04), all reactive expressions are already
// wrapped in compute() before reaching the jsx-runtime.

import { _markedStaticHtml, _ssrLinkEmitted } from "./dom/active-link";
import {
  _hSSRTemplate,
  _ssrAttrText,
  _ssrChildText,
  escapeHtml,
  Fragment,
  h,
  SafeHtml,
  type SSRTemplate,
} from "./dom/h";
import type { TrustedHtml } from "./dom/trusted-html";
import { _ssrStringMode } from "./reactivity/env";

export { Fragment };

type Props = Record<string, unknown> & { children?: unknown };
type Tag = string | ((props: Record<string, unknown>) => Node);

// jsx — used by TS for elements with zero or one child. The automatic runtime
// passes `key` as a separate 3rd argument (not in props); forward it into props
// so h() can record it (<For> keyed reconciliation + data-fast-key for hydration).
//
// No child is passed as one undefined child, as jsxDEV (jsxs) does: `fast dev`
// and the server compile to jsxDEV, a production client build to jsx, and a
// component must see the same `children` (undefined, not []) in all three.
export function jsx(type: Tag, { children, ...props }: Props, key?: unknown): Node {
  if (key !== undefined) (props as Record<string, unknown>).key = key;
  return h(type, props as Record<string, unknown>, children as never);
}

// jsxs — used by TS for elements with multiple children (children is an array)
export function jsxs(type: Tag, { children, ...props }: Props, key?: unknown): Node {
  if (key !== undefined) (props as Record<string, unknown>).key = key;
  const kids = Array.isArray(children) ? children : [children];
  return h(type, props as Record<string, unknown>, ...(kids as never[]));
}

// jsxDEV — development mode alias (same behaviour as jsxs)
export const jsxDEV = jsxs;

// ---------------------------------------------------------------------------
// The compiler's SSR target (@fast/compiler, ssr-templates.ts) turns intrinsic
// elements of server modules into these calls. In string mode they render the
// markup jsx() would have, from precomputed static parts. Outside it they build
// the element through h() from the template's shape, as jsx() would.
// ---------------------------------------------------------------------------

type ShapeValue = string | true | { v: number };
type ShapeNode = string | { v: number } | ShapeElement;
type ShapeElement = [string, [string, ShapeValue][], ShapeNode[]];

interface CompiledElement extends SSRTemplate {
  shape: ShapeElement;
}

interface CompiledStatic {
  html: string;
  shape: ShapeElement;
}

function isHole(value: ShapeValue | ShapeNode): value is { v: number } {
  return typeof value === "object" && !Array.isArray(value);
}

function buildShape(shape: ShapeElement, values: unknown[]): Node {
  const [tag, attrs, children] = shape;
  const props: Record<string, unknown> = {};
  for (const [name, value] of attrs) props[name] = isHole(value) ? values[value.v] : value;
  const kids = children.map((child) => {
    if (typeof child === "string") return child;
    if (isHole(child)) return values[child.v];
    return buildShape(child, values);
  });
  return h(tag, props, ...(kids as never[]));
}

export function _ssrElement(template: CompiledElement, ...values: unknown[]): Node {
  if (_ssrStringMode) return _hSSRTemplate(template, values);
  return buildShape(template.shape, values);
}

export function _ssrStatic(template: CompiledStatic): Node {
  if (_ssrStringMode) return new SafeHtml(_markedStaticHtml(template)) as unknown as Node;
  return buildShape(template.shape, []);
}

// Used by the compiler's per-element renderers: see _ssrAttrText in dom/h.ts.
export { _ssrAttrText, _ssrChildText, escapeHtml as _ssrEscape, SafeHtml };

// A function, not a re-exported binding, so a bundler cannot hand a renderer a stale copy.
export function _ssrOn(writesLink?: 1): boolean {
  // A renderer whose markup holds an <a> says so; the page render marks it (PRD-133).
  if (writesLink !== undefined && _ssrStringMode) _ssrLinkEmitted();
  return _ssrStringMode;
}

// ---------------------------------------------------------------------------
// TypeScript JSX type declarations
// ---------------------------------------------------------------------------

declare global {
  namespace JSX {
    type Element = Node;

    interface ElementClass {
      // Component functions return Node — no class component model
    }

    interface ElementChildrenAttribute {
      children: unknown;
    }

    /**
     * Props TypeScript allows on every element and component without the
     * component declaring them.
     *
     * `key` belongs here: it is a framework concern that `h()` strips before
     * the component sees its props, so requiring every component to declare it
     * would be asking authors to type a prop they never receive. Without this
     * declaration, `<Row key={item.id} />` is a type error on any component.
     */
    interface IntrinsicAttributes {
      key?: string | number | Reactive<string | number>;
    }

    /**
     * Anything JSX may produce as a child.
     *
     * `h()` accepts nodes, text, numbers, arrays and thunks, so a component
     * that declares `children?: Node` rejects `<Button>Save</Button>` even
     * though that is exactly how it will be called. Components should type
     * their children as this.
     */
    type Children =
      | Node
      | string
      | number
      | boolean
      | null
      | undefined
      | Children[]
      | (() => Children)
      // A signal is a first-class child: `{compute(() => count.value)}` is the
      // ordinary way to write reactive text. Typed as Reactive<unknown> rather
      // than Reactive<Children> because the latter references this alias
      // through its own type parameter, which TypeScript cannot resolve.
      | Reactive<unknown>;

    // ---------------------------------------------------------------------------
    // Reactive value wrapper — matches State<T> and Computed<T> duck type.
    // Allows signal values to be passed directly as props without .value.
    // ---------------------------------------------------------------------------
    type Reactive<T> = { readonly value: T; subscribe(cb: (v: T) => void): () => void };
    type MaybeReactive<T> = T | Reactive<T>;
    // What bind:value= and bind:checked= write to: a state(), a form field, or a
    // store member. A store member is typed as its plain value because the box
    // around it only exists after compilation, so the compiler, not the type,
    // rejects a source it cannot write to.
    type Bindable<T> = { value: T } | T;

    // ---------------------------------------------------------------------------
    // CSS property object — camelCase keys with string or numeric values.
    // ---------------------------------------------------------------------------
    interface CSSProperties {
      [key: string]: string | number | null | undefined;
    }

    // ---------------------------------------------------------------------------
    // Fast synthetic event handlers — framework-specific events not in the DOM.
    // ---------------------------------------------------------------------------
    /**
     * An event prop's handler. `this` is the element the prop is on, as for a
     * native listener, and the element is also the last argument so an arrow
     * function can reach it: `(event, el) => ...`.
     *
     * Declared as a method so its parameters are bivariant: a `<div>` handler
     * must still fit the wider `[tag: string]` fallback in IntrinsicElements.
     */
    type ElementHandler<E extends Element, A> = {
      handler(this: E, arg: A, el: E): void;
    }["handler"];

    interface SyntheticEventHandlers<E extends Element = HTMLElement> {
      /** Fires only when the input value actually changes (differs from previous). */
      onValueChange?: ElementHandler<E, string>;
      /** Fires after the user stops typing for a configurable delay (default 300ms). */
      onDebouncedChange?: ElementHandler<E, string>;
      /**
       * Fires once after rapid clicks settle.
       * Pass a tuple [handler, delayMs] to customise the delay:
       *   onDebouncedClick={[fn, 500]}
       */
      onDebouncedClick?: ElementHandler<E, MouseEvent> | [ElementHandler<E, MouseEvent>, number];
      /** Fires when a click lands outside this element's subtree. */
      onClickOutside?: ElementHandler<E, Event>;
      /** Fires via IntersectionObserver when the element enters the viewport. */
      onVisible?: ElementHandler<E, IntersectionObserverEntry>;
      /** Fires via IntersectionObserver when the element leaves the viewport. */
      onHidden?: ElementHandler<E, IntersectionObserverEntry>;
      /** Fires via ResizeObserver when the element's size changes. */
      onResize?: ElementHandler<E, ResizeObserverEntry>;
      /** Fires when focus enters this element's subtree (fires once, not per child). */
      onFocusWithin?: ElementHandler<E, FocusEvent>;
      /** Fires when focus leaves this element's subtree entirely. */
      onBlurWithin?: ElementHandler<E, FocusEvent>;
    }

    // ---------------------------------------------------------------------------
    // Fast lifecycle event handlers — tied to the component scheduler.
    // ---------------------------------------------------------------------------
    interface LifecycleEventHandlers {
      /** Called after the element is inserted into the DOM. */
      onMount?: (el: Element) => void;
      /** Called before the element is removed from the DOM. */
      onUnmount?: () => void;
      /** Called after each reactive DOM patch on this element. */
      onRender?: () => void;
      /** Called before each reactive DOM patch; return false to cancel the update. */
      onBeforeRender?: () => boolean | undefined;
    }

    // ---------------------------------------------------------------------------
    // Standard DOM event handlers — typed with their native event types.
    // ---------------------------------------------------------------------------
    interface DOMEventHandlers<E extends Element = HTMLElement> {
      onClick?: ElementHandler<E, MouseEvent>;
      onDblClick?: ElementHandler<E, MouseEvent>;
      onMouseDown?: ElementHandler<E, MouseEvent>;
      onMouseUp?: ElementHandler<E, MouseEvent>;
      onMouseMove?: ElementHandler<E, MouseEvent>;
      onMouseEnter?: ElementHandler<E, MouseEvent>;
      onMouseLeave?: ElementHandler<E, MouseEvent>;
      onMouseOver?: ElementHandler<E, MouseEvent>;
      onMouseOut?: ElementHandler<E, MouseEvent>;
      onContextMenu?: ElementHandler<E, MouseEvent>;
      onKeyDown?: ElementHandler<E, KeyboardEvent>;
      onKeyUp?: ElementHandler<E, KeyboardEvent>;
      /** @deprecated Use onKeyDown or onKeyUp instead. */
      onKeyPress?: ElementHandler<E, KeyboardEvent>;
      onFocus?: ElementHandler<E, FocusEvent>;
      onBlur?: ElementHandler<E, FocusEvent>;
      onChange?: ElementHandler<E, Event>;
      onInput?: ElementHandler<E, InputEvent>;
      onSubmit?: ElementHandler<E, SubmitEvent>;
      onReset?: ElementHandler<E, Event>;
      onScroll?: ElementHandler<E, Event>;
      onWheel?: ElementHandler<E, WheelEvent>;
      onPointerDown?: ElementHandler<E, PointerEvent>;
      onPointerUp?: ElementHandler<E, PointerEvent>;
      onPointerMove?: ElementHandler<E, PointerEvent>;
      onPointerEnter?: ElementHandler<E, PointerEvent>;
      onPointerLeave?: ElementHandler<E, PointerEvent>;
      onPointerOver?: ElementHandler<E, PointerEvent>;
      onPointerOut?: ElementHandler<E, PointerEvent>;
      onPointerCancel?: ElementHandler<E, PointerEvent>;
      onTouchStart?: ElementHandler<E, TouchEvent>;
      onTouchEnd?: ElementHandler<E, TouchEvent>;
      onTouchMove?: ElementHandler<E, TouchEvent>;
      onTouchCancel?: ElementHandler<E, TouchEvent>;
      onDragStart?: ElementHandler<E, DragEvent>;
      onDrag?: ElementHandler<E, DragEvent>;
      onDragEnd?: ElementHandler<E, DragEvent>;
      onDragEnter?: ElementHandler<E, DragEvent>;
      onDragLeave?: ElementHandler<E, DragEvent>;
      onDragOver?: ElementHandler<E, DragEvent>;
      onDrop?: ElementHandler<E, DragEvent>;
      onLoad?: ElementHandler<E, Event>;
      onError?: ElementHandler<E, Event>;
      onAnimationStart?: ElementHandler<E, AnimationEvent>;
      onAnimationEnd?: ElementHandler<E, AnimationEvent>;
      onAnimationIteration?: ElementHandler<E, AnimationEvent>;
      onTransitionEnd?: ElementHandler<E, TransitionEvent>;
      onTransitionStart?: ElementHandler<E, TransitionEvent>;
      onSelect?: ElementHandler<E, Event>;
      onCopy?: ElementHandler<E, ClipboardEvent>;
      onCut?: ElementHandler<E, ClipboardEvent>;
      onPaste?: ElementHandler<E, ClipboardEvent>;
    }

    // ---------------------------------------------------------------------------
    // ARIA attributes — typed for all ARIA 1.2 roles and states.
    // ---------------------------------------------------------------------------
    interface AriaAttributes {
      role?: MaybeReactive<string>;
      "aria-label"?: MaybeReactive<string>;
      "aria-labelledby"?: MaybeReactive<string>;
      "aria-describedby"?: MaybeReactive<string>;
      "aria-details"?: MaybeReactive<string>;
      "aria-hidden"?: MaybeReactive<boolean | "true" | "false">;
      "aria-expanded"?: MaybeReactive<boolean | "true" | "false">;
      "aria-checked"?: MaybeReactive<boolean | "true" | "false" | "mixed">;
      "aria-selected"?: MaybeReactive<boolean | "true" | "false">;
      "aria-disabled"?: MaybeReactive<boolean | "true" | "false">;
      "aria-required"?: MaybeReactive<boolean | "true" | "false">;
      "aria-invalid"?: MaybeReactive<boolean | "true" | "false" | "grammar" | "spelling">;
      "aria-live"?: MaybeReactive<"assertive" | "polite" | "off">;
      "aria-atomic"?: MaybeReactive<boolean | "true" | "false">;
      "aria-relevant"?: MaybeReactive<string>;
      "aria-controls"?: MaybeReactive<string>;
      "aria-owns"?: MaybeReactive<string>;
      "aria-haspopup"?: MaybeReactive<
        boolean | "true" | "false" | "menu" | "listbox" | "tree" | "grid" | "dialog"
      >;
      "aria-level"?: MaybeReactive<number>;
      "aria-placeholder"?: MaybeReactive<string>;
      "aria-readonly"?: MaybeReactive<boolean | "true" | "false">;
      "aria-multiline"?: MaybeReactive<boolean | "true" | "false">;
      "aria-multiselectable"?: MaybeReactive<boolean | "true" | "false">;
      "aria-orientation"?: MaybeReactive<"horizontal" | "vertical">;
      "aria-pressed"?: MaybeReactive<boolean | "true" | "false" | "mixed">;
      "aria-sort"?: MaybeReactive<"none" | "ascending" | "descending" | "other">;
      "aria-valuemin"?: MaybeReactive<number>;
      "aria-valuemax"?: MaybeReactive<number>;
      "aria-valuenow"?: MaybeReactive<number>;
      "aria-valuetext"?: MaybeReactive<string>;
      "aria-current"?: MaybeReactive<
        boolean | "true" | "false" | "page" | "step" | "location" | "date" | "time"
      >;
      "aria-autocomplete"?: MaybeReactive<"none" | "inline" | "list" | "both">;
      "aria-activedescendant"?: MaybeReactive<string>;
      "aria-colcount"?: MaybeReactive<number>;
      "aria-colindex"?: MaybeReactive<number>;
      "aria-colspan"?: MaybeReactive<number>;
      "aria-rowcount"?: MaybeReactive<number>;
      "aria-rowindex"?: MaybeReactive<number>;
      "aria-rowspan"?: MaybeReactive<number>;
      "aria-setsize"?: MaybeReactive<number>;
      "aria-posinset"?: MaybeReactive<number>;
      "aria-errormessage"?: MaybeReactive<string>;
      "aria-flowto"?: MaybeReactive<string>;
      "aria-modal"?: MaybeReactive<boolean | "true" | "false">;
      "aria-roledescription"?: MaybeReactive<string>;
    }

    // ---------------------------------------------------------------------------
    // Base HTML attributes — extended by all element-specific interfaces.
    // The [key: string] fallback allows arbitrary data-* and unknown attributes.
    // ---------------------------------------------------------------------------
    interface HTMLAttributes<E extends Element = HTMLElement>
      extends
        DOMEventHandlers<E>,
        SyntheticEventHandlers<E>,
        LifecycleEventHandlers,
        AriaAttributes {
      // Framework metadata — not written to the DOM
      children?: unknown;
      key?: unknown;
      // Global HTML attributes
      id?: MaybeReactive<string>;
      /**
       * The element's class list. `class` and `className` are the same attribute;
       * given both, they are joined with a space, `class` first.
       */
      class?: MaybeReactive<string>;
      /**
       * The element's class list. `class` and `className` are the same attribute;
       * given both, they are joined with a space, `class` first.
       */
      className?: MaybeReactive<string>;
      style?: MaybeReactive<string | CSSProperties>;
      title?: MaybeReactive<string>;
      lang?: MaybeReactive<string>;
      dir?: MaybeReactive<"ltr" | "rtl" | "auto">;
      hidden?: MaybeReactive<boolean | string>;
      draggable?: MaybeReactive<boolean>;
      spellcheck?: MaybeReactive<boolean>;
      contenteditable?: MaybeReactive<boolean | "true" | "false" | "inherit" | "plaintext-only">;
      tabIndex?: MaybeReactive<number>;
      accesskey?: MaybeReactive<string>;
      autocapitalize?: MaybeReactive<"off" | "none" | "on" | "sentences" | "words" | "characters">;
      autofocus?: MaybeReactive<boolean>;
      enterkeyhint?: MaybeReactive<
        "enter" | "done" | "go" | "next" | "previous" | "search" | "send"
      >;
      inputmode?: MaybeReactive<
        "none" | "text" | "decimal" | "numeric" | "tel" | "search" | "email" | "url"
      >;
      translate?: MaybeReactive<"yes" | "no">;
      popover?: MaybeReactive<"auto" | "manual" | "">;
      /**
       * The element's content as HTML, written verbatim on the server and adopted
       * as it is by hydration. Takes a TrustedHtml from trustedHtml(), never a plain
       * string, and replaces children: an element with innerHTML has none.
       */
      innerHTML?: MaybeReactive<TrustedHtml>;
      // data-* is always the app's: Fast reads none of them (PRD-133). A boolean or a
      // number renders as its text; null and undefined leave the attribute out.
      [key: `data-${string}`]: MaybeReactive<string | number | boolean | null | undefined>;
      // Catch-all for any other attribute
      [key: string]: unknown;
    }

    // ---------------------------------------------------------------------------
    // Element-specific attribute interfaces
    // ---------------------------------------------------------------------------

    interface AnchorHTMLAttributes extends HTMLAttributes<HTMLAnchorElement> {
      href?: MaybeReactive<string>;
      target?: MaybeReactive<"_blank" | "_self" | "_parent" | "_top" | string>;
      rel?: MaybeReactive<string>;
      download?: MaybeReactive<string | boolean>;
      hreflang?: MaybeReactive<string>;
      media?: MaybeReactive<string>;
      ping?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      // Fast SPA navigation props, not written to the DOM
      /**
       * A class added while this link's path is the current page, and removed when it
       * is not. Other classes are untouched. The link also gets `aria-current="page"`.
       */
      activeClass?: MaybeReactive<string>;
      prefetch?: boolean;
    }

    interface ButtonHTMLAttributes extends HTMLAttributes<HTMLButtonElement> {
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      formaction?: MaybeReactive<string>;
      formenctype?: MaybeReactive<string>;
      formmethod?: MaybeReactive<"get" | "post">;
      formnovalidate?: MaybeReactive<boolean>;
      formtarget?: MaybeReactive<string>;
      name?: MaybeReactive<string>;
      type?: MaybeReactive<"button" | "submit" | "reset">;
      value?: MaybeReactive<string>;
      popovertarget?: MaybeReactive<string>;
      popovertargetaction?: MaybeReactive<"hide" | "show" | "toggle">;
    }

    interface InputHTMLAttributes extends HTMLAttributes<HTMLInputElement> {
      accept?: MaybeReactive<string>;
      alt?: MaybeReactive<string>;
      autocomplete?: MaybeReactive<string>;
      capture?: MaybeReactive<"user" | "environment">;
      checked?: MaybeReactive<boolean>;
      // A radio compares the bound value with its own value=, so any type is allowed.
      "bind:checked"?: Bindable<unknown>;
      dirname?: MaybeReactive<string>;
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      formaction?: MaybeReactive<string>;
      formenctype?: MaybeReactive<string>;
      formmethod?: MaybeReactive<"get" | "post">;
      formnovalidate?: MaybeReactive<boolean>;
      formtarget?: MaybeReactive<string>;
      height?: MaybeReactive<number | string>;
      list?: MaybeReactive<string>;
      max?: MaybeReactive<number | string>;
      maxlength?: MaybeReactive<number>;
      min?: MaybeReactive<number | string>;
      minlength?: MaybeReactive<number>;
      multiple?: MaybeReactive<boolean>;
      name?: MaybeReactive<string>;
      pattern?: MaybeReactive<string>;
      placeholder?: MaybeReactive<string>;
      readonly?: MaybeReactive<boolean>;
      required?: MaybeReactive<boolean>;
      size?: MaybeReactive<number>;
      src?: MaybeReactive<string>;
      step?: MaybeReactive<number | "any">;
      type?: MaybeReactive<
        | "button"
        | "checkbox"
        | "color"
        | "date"
        | "datetime-local"
        | "email"
        | "file"
        | "hidden"
        | "image"
        | "month"
        | "number"
        | "password"
        | "radio"
        | "range"
        | "reset"
        | "search"
        | "submit"
        | "tel"
        | "text"
        | "time"
        | "url"
        | "week"
      >;
      value?: MaybeReactive<string | number | readonly string[]>;
      "bind:value"?: Bindable<string | number | null>;
      width?: MaybeReactive<number | string>;
    }

    interface SelectHTMLAttributes extends HTMLAttributes<HTMLSelectElement> {
      autocomplete?: MaybeReactive<string>;
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      multiple?: MaybeReactive<boolean>;
      name?: MaybeReactive<string>;
      required?: MaybeReactive<boolean>;
      size?: MaybeReactive<number>;
      value?: MaybeReactive<string | readonly string[] | number>;
      "bind:value"?: Bindable<string | number | null | readonly string[]>;
    }

    interface TextareaHTMLAttributes extends HTMLAttributes<HTMLTextAreaElement> {
      autocomplete?: MaybeReactive<string>;
      cols?: MaybeReactive<number>;
      dirname?: MaybeReactive<string>;
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      maxlength?: MaybeReactive<number>;
      minlength?: MaybeReactive<number>;
      name?: MaybeReactive<string>;
      placeholder?: MaybeReactive<string>;
      readonly?: MaybeReactive<boolean>;
      required?: MaybeReactive<boolean>;
      rows?: MaybeReactive<number>;
      wrap?: MaybeReactive<"hard" | "soft" | "off">;
      value?: MaybeReactive<string>;
      "bind:value"?: Bindable<string>;
    }

    interface FormHTMLAttributes extends HTMLAttributes<HTMLFormElement> {
      acceptcharset?: MaybeReactive<string>;
      action?: MaybeReactive<string>;
      autocomplete?: MaybeReactive<"on" | "off">;
      enctype?: MaybeReactive<
        "application/x-www-form-urlencoded" | "multipart/form-data" | "text/plain"
      >;
      method?: MaybeReactive<"get" | "post" | "dialog">;
      name?: MaybeReactive<string>;
      novalidate?: MaybeReactive<boolean>;
      rel?: MaybeReactive<string>;
      target?: MaybeReactive<string>;
    }

    interface ImageHTMLAttributes extends HTMLAttributes<HTMLImageElement> {
      alt?: MaybeReactive<string>;
      crossorigin?: MaybeReactive<"anonymous" | "use-credentials" | "">;
      decoding?: MaybeReactive<"sync" | "async" | "auto">;
      fetchpriority?: MaybeReactive<"high" | "low" | "auto">;
      height?: MaybeReactive<number | string>;
      ismap?: MaybeReactive<boolean>;
      loading?: MaybeReactive<"eager" | "lazy">;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      sizes?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srcset?: MaybeReactive<string>;
      usemap?: MaybeReactive<string>;
      width?: MaybeReactive<number | string>;
    }

    interface LabelHTMLAttributes extends HTMLAttributes<HTMLLabelElement> {
      /** Preferred camelCase alias for the `for` attribute. */
      htmlFor?: MaybeReactive<string>;
      for?: MaybeReactive<string>;
      form?: MaybeReactive<string>;
    }

    interface ScriptHTMLAttributes extends HTMLAttributes<HTMLScriptElement> {
      async?: MaybeReactive<boolean>;
      crossorigin?: MaybeReactive<string>;
      defer?: MaybeReactive<boolean>;
      integrity?: MaybeReactive<string>;
      nomodule?: MaybeReactive<boolean>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      src?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
    }

    interface LinkHTMLAttributes extends HTMLAttributes<HTMLLinkElement> {
      as?: MaybeReactive<string>;
      crossorigin?: MaybeReactive<string>;
      disabled?: MaybeReactive<boolean>;
      href?: MaybeReactive<string>;
      hreflang?: MaybeReactive<string>;
      imagesizes?: MaybeReactive<string>;
      imagesrcset?: MaybeReactive<string>;
      integrity?: MaybeReactive<string>;
      media?: MaybeReactive<string>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      rel?: MaybeReactive<string>;
      sizes?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
    }

    interface MetaHTMLAttributes extends HTMLAttributes<HTMLMetaElement> {
      charset?: MaybeReactive<string>;
      content?: MaybeReactive<string>;
      "http-equiv"?: MaybeReactive<string>;
      name?: MaybeReactive<string>;
      media?: MaybeReactive<string>;
    }

    interface TableHTMLAttributes extends HTMLAttributes<HTMLTableElement> {
      cellpadding?: MaybeReactive<string | number>;
      cellspacing?: MaybeReactive<string | number>;
      summary?: MaybeReactive<string>;
    }

    interface TdHTMLAttributes extends HTMLAttributes<HTMLTableCellElement> {
      colspan?: MaybeReactive<number>;
      headers?: MaybeReactive<string>;
      rowspan?: MaybeReactive<number>;
    }

    interface ThHTMLAttributes extends HTMLAttributes<HTMLTableCellElement> {
      abbr?: MaybeReactive<string>;
      colspan?: MaybeReactive<number>;
      headers?: MaybeReactive<string>;
      rowspan?: MaybeReactive<number>;
      scope?: MaybeReactive<"col" | "colgroup" | "row" | "rowgroup">;
    }

    interface IframeHTMLAttributes extends HTMLAttributes<HTMLIFrameElement> {
      allow?: MaybeReactive<string>;
      allowfullscreen?: MaybeReactive<boolean>;
      height?: MaybeReactive<number | string>;
      loading?: MaybeReactive<"eager" | "lazy">;
      name?: MaybeReactive<string>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      sandbox?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srcdoc?: MaybeReactive<string>;
      width?: MaybeReactive<number | string>;
    }

    interface VideoHTMLAttributes extends HTMLAttributes<HTMLVideoElement> {
      autoplay?: MaybeReactive<boolean>;
      controls?: MaybeReactive<boolean>;
      controlslist?: MaybeReactive<string>;
      crossorigin?: MaybeReactive<"anonymous" | "use-credentials" | "">;
      disablepictureinpicture?: MaybeReactive<boolean>;
      disableremoteplayback?: MaybeReactive<boolean>;
      height?: MaybeReactive<number | string>;
      loop?: MaybeReactive<boolean>;
      muted?: MaybeReactive<boolean>;
      playsinline?: MaybeReactive<boolean>;
      poster?: MaybeReactive<string>;
      preload?: MaybeReactive<"none" | "metadata" | "auto" | "">;
      src?: MaybeReactive<string>;
      width?: MaybeReactive<number | string>;
    }

    interface AudioHTMLAttributes extends HTMLAttributes<HTMLAudioElement> {
      autoplay?: MaybeReactive<boolean>;
      controls?: MaybeReactive<boolean>;
      crossorigin?: MaybeReactive<"anonymous" | "use-credentials" | "">;
      loop?: MaybeReactive<boolean>;
      muted?: MaybeReactive<boolean>;
      preload?: MaybeReactive<"none" | "metadata" | "auto" | "">;
      src?: MaybeReactive<string>;
    }

    interface SourceHTMLAttributes extends HTMLAttributes<HTMLSourceElement> {
      height?: MaybeReactive<number | string>;
      media?: MaybeReactive<string>;
      sizes?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srcset?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
      width?: MaybeReactive<number | string>;
    }

    interface TrackHTMLAttributes extends HTMLAttributes<HTMLTrackElement> {
      default?: MaybeReactive<boolean>;
      kind?: MaybeReactive<"subtitles" | "captions" | "descriptions" | "chapters" | "metadata">;
      label?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srclang?: MaybeReactive<string>;
    }

    interface OptionHTMLAttributes extends HTMLAttributes<HTMLOptionElement> {
      disabled?: MaybeReactive<boolean>;
      label?: MaybeReactive<string>;
      selected?: MaybeReactive<boolean>;
      value?: MaybeReactive<string | number | readonly string[]>;
    }

    interface OptgroupHTMLAttributes extends HTMLAttributes<HTMLOptGroupElement> {
      disabled?: MaybeReactive<boolean>;
      label?: MaybeReactive<string>;
    }

    interface FieldsetHTMLAttributes extends HTMLAttributes<HTMLFieldSetElement> {
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      name?: MaybeReactive<string>;
    }

    interface DetailsHTMLAttributes extends HTMLAttributes<HTMLDetailsElement> {
      open?: MaybeReactive<boolean>;
      name?: MaybeReactive<string>;
    }

    interface DialogHTMLAttributes extends HTMLAttributes<HTMLDialogElement> {
      open?: MaybeReactive<boolean>;
    }

    interface ColHTMLAttributes extends HTMLAttributes<HTMLTableColElement> {
      span?: MaybeReactive<number>;
      width?: MaybeReactive<number | string>;
    }

    interface ColgroupHTMLAttributes extends HTMLAttributes<HTMLTableColElement> {
      span?: MaybeReactive<number>;
    }

    interface OlHTMLAttributes extends HTMLAttributes<HTMLOListElement> {
      reversed?: MaybeReactive<boolean>;
      start?: MaybeReactive<number>;
      type?: MaybeReactive<"1" | "a" | "A" | "i" | "I">;
    }

    interface LiHTMLAttributes extends HTMLAttributes<HTMLLIElement> {
      value?: MaybeReactive<number>;
    }

    interface BlockquoteHTMLAttributes extends HTMLAttributes<HTMLQuoteElement> {
      cite?: MaybeReactive<string>;
    }

    interface TimeHTMLAttributes extends HTMLAttributes<HTMLTimeElement> {
      datetime?: MaybeReactive<string>;
    }

    interface DataHTMLAttributes extends HTMLAttributes<HTMLDataElement> {
      value?: MaybeReactive<string | readonly string[] | number>;
    }

    interface MeterHTMLAttributes extends HTMLAttributes<HTMLMeterElement> {
      form?: MaybeReactive<string>;
      high?: MaybeReactive<number>;
      low?: MaybeReactive<number>;
      max?: MaybeReactive<number | string>;
      min?: MaybeReactive<number | string>;
      optimum?: MaybeReactive<number>;
      value?: MaybeReactive<string | readonly string[] | number>;
    }

    interface ProgressHTMLAttributes extends HTMLAttributes<HTMLProgressElement> {
      max?: MaybeReactive<number | string>;
      value?: MaybeReactive<string | number>;
    }

    interface SlotHTMLAttributes extends HTMLAttributes<HTMLSlotElement> {
      name?: MaybeReactive<string>;
    }

    // SVG — broad catch-all since SVG has hundreds of attributes
    interface SVGAttributes<E extends Element = SVGElement>
      extends DOMEventHandlers<E>, SyntheticEventHandlers<E>, LifecycleEventHandlers {
      children?: unknown;
      key?: unknown;
      /**
       * The element's class list. `class` and `className` are the same attribute;
       * given both, they are joined with a space, `class` first.
       */
      class?: MaybeReactive<string>;
      /**
       * The element's class list. `class` and `className` are the same attribute;
       * given both, they are joined with a space, `class` first.
       */
      className?: MaybeReactive<string>;
      style?: MaybeReactive<string | CSSProperties>;
      id?: MaybeReactive<string>;
      // Common SVG presentation attributes
      fill?: MaybeReactive<string>;
      stroke?: MaybeReactive<string>;
      "stroke-width"?: MaybeReactive<number | string>;
      "stroke-linecap"?: MaybeReactive<"butt" | "round" | "square" | "inherit">;
      "stroke-linejoin"?: MaybeReactive<"miter" | "round" | "bevel" | "inherit">;
      "stroke-dasharray"?: MaybeReactive<string | number>;
      "stroke-dashoffset"?: MaybeReactive<string | number>;
      "stroke-opacity"?: MaybeReactive<number | string>;
      "fill-opacity"?: MaybeReactive<number | string>;
      "fill-rule"?: MaybeReactive<"nonzero" | "evenodd" | "inherit">;
      opacity?: MaybeReactive<number | string>;
      transform?: MaybeReactive<string>;
      "clip-path"?: MaybeReactive<string>;
      "clip-rule"?: MaybeReactive<"nonzero" | "evenodd" | "inherit">;
      mask?: MaybeReactive<string>;
      filter?: MaybeReactive<string>;
      // Geometry
      x?: MaybeReactive<number | string>;
      y?: MaybeReactive<number | string>;
      width?: MaybeReactive<number | string>;
      height?: MaybeReactive<number | string>;
      cx?: MaybeReactive<number | string>;
      cy?: MaybeReactive<number | string>;
      r?: MaybeReactive<number | string>;
      rx?: MaybeReactive<number | string>;
      ry?: MaybeReactive<number | string>;
      x1?: MaybeReactive<number | string>;
      y1?: MaybeReactive<number | string>;
      x2?: MaybeReactive<number | string>;
      y2?: MaybeReactive<number | string>;
      points?: MaybeReactive<string>;
      d?: MaybeReactive<string>;
      // Viewport
      viewBox?: MaybeReactive<string>;
      preserveAspectRatio?: MaybeReactive<string>;
      xmlns?: MaybeReactive<string>;
      "xmlns:xlink"?: MaybeReactive<string>;
      // Text
      "font-size"?: MaybeReactive<number | string>;
      "font-family"?: MaybeReactive<string>;
      "font-weight"?: MaybeReactive<number | string>;
      "text-anchor"?: MaybeReactive<"start" | "middle" | "end" | "inherit">;
      "dominant-baseline"?: MaybeReactive<string>;
      // References
      href?: MaybeReactive<string>;
      "xlink:href"?: MaybeReactive<string>;
      xlinkHref?: MaybeReactive<string>;
      [key: `data-${string}`]: MaybeReactive<string | number | boolean | null | undefined>;
      // Catch-all for remaining SVG attributes
      [key: string]: unknown;
    }

    // ---------------------------------------------------------------------------
    // IntrinsicElements — maps JSX tag names to their attribute interfaces.
    // ---------------------------------------------------------------------------
    interface HTMLIntrinsicElements {
      // Content sectioning
      address: HTMLAttributes<HTMLElementTagNameMap["address"]>;
      article: HTMLAttributes<HTMLElementTagNameMap["article"]>;
      aside: HTMLAttributes<HTMLElementTagNameMap["aside"]>;
      footer: HTMLAttributes<HTMLElementTagNameMap["footer"]>;
      header: HTMLAttributes<HTMLElementTagNameMap["header"]>;
      h1: HTMLAttributes<HTMLElementTagNameMap["h1"]>;
      h2: HTMLAttributes<HTMLElementTagNameMap["h2"]>;
      h3: HTMLAttributes<HTMLElementTagNameMap["h3"]>;
      h4: HTMLAttributes<HTMLElementTagNameMap["h4"]>;
      h5: HTMLAttributes<HTMLElementTagNameMap["h5"]>;
      h6: HTMLAttributes<HTMLElementTagNameMap["h6"]>;
      hgroup: HTMLAttributes<HTMLElementTagNameMap["hgroup"]>;
      main: HTMLAttributes<HTMLElementTagNameMap["main"]>;
      nav: HTMLAttributes<HTMLElementTagNameMap["nav"]>;
      section: HTMLAttributes<HTMLElementTagNameMap["section"]>;
      search: HTMLAttributes<HTMLElementTagNameMap["search"]>;
      // Text content
      blockquote: BlockquoteHTMLAttributes;
      dd: HTMLAttributes<HTMLElementTagNameMap["dd"]>;
      div: HTMLAttributes<HTMLElementTagNameMap["div"]>;
      dl: HTMLAttributes<HTMLElementTagNameMap["dl"]>;
      dt: HTMLAttributes<HTMLElementTagNameMap["dt"]>;
      figcaption: HTMLAttributes<HTMLElementTagNameMap["figcaption"]>;
      figure: HTMLAttributes<HTMLElementTagNameMap["figure"]>;
      hr: HTMLAttributes<HTMLElementTagNameMap["hr"]>;
      li: LiHTMLAttributes;
      menu: HTMLAttributes<HTMLElementTagNameMap["menu"]>;
      ol: OlHTMLAttributes;
      p: HTMLAttributes<HTMLElementTagNameMap["p"]>;
      pre: HTMLAttributes<HTMLElementTagNameMap["pre"]>;
      ul: HTMLAttributes<HTMLElementTagNameMap["ul"]>;
      // Inline text semantics
      a: AnchorHTMLAttributes;
      abbr: HTMLAttributes<HTMLElementTagNameMap["abbr"]>;
      b: HTMLAttributes<HTMLElementTagNameMap["b"]>;
      bdi: HTMLAttributes<HTMLElementTagNameMap["bdi"]>;
      bdo: HTMLAttributes<HTMLElementTagNameMap["bdo"]>;
      br: HTMLAttributes<HTMLElementTagNameMap["br"]>;
      cite: HTMLAttributes<HTMLElementTagNameMap["cite"]>;
      code: HTMLAttributes<HTMLElementTagNameMap["code"]>;
      data: DataHTMLAttributes;
      dfn: HTMLAttributes<HTMLElementTagNameMap["dfn"]>;
      em: HTMLAttributes<HTMLElementTagNameMap["em"]>;
      i: HTMLAttributes<HTMLElementTagNameMap["i"]>;
      kbd: HTMLAttributes<HTMLElementTagNameMap["kbd"]>;
      mark: HTMLAttributes<HTMLElementTagNameMap["mark"]>;
      q: HTMLAttributes<HTMLElementTagNameMap["q"]>;
      rp: HTMLAttributes<HTMLElementTagNameMap["rp"]>;
      rt: HTMLAttributes<HTMLElementTagNameMap["rt"]>;
      ruby: HTMLAttributes<HTMLElementTagNameMap["ruby"]>;
      s: HTMLAttributes<HTMLElementTagNameMap["s"]>;
      samp: HTMLAttributes<HTMLElementTagNameMap["samp"]>;
      small: HTMLAttributes<HTMLElementTagNameMap["small"]>;
      span: HTMLAttributes<HTMLElementTagNameMap["span"]>;
      strong: HTMLAttributes<HTMLElementTagNameMap["strong"]>;
      sub: HTMLAttributes<HTMLElementTagNameMap["sub"]>;
      sup: HTMLAttributes<HTMLElementTagNameMap["sup"]>;
      time: TimeHTMLAttributes;
      u: HTMLAttributes<HTMLElementTagNameMap["u"]>;
      var: HTMLAttributes<HTMLElementTagNameMap["var"]>;
      wbr: HTMLAttributes<HTMLElementTagNameMap["wbr"]>;
      // Image and multimedia
      area: HTMLAttributes<HTMLElementTagNameMap["area"]>;
      audio: AudioHTMLAttributes;
      img: ImageHTMLAttributes;
      map: HTMLAttributes<HTMLElementTagNameMap["map"]>;
      track: TrackHTMLAttributes;
      video: VideoHTMLAttributes;
      // Embedded content
      embed: HTMLAttributes<HTMLElementTagNameMap["embed"]>;
      iframe: IframeHTMLAttributes;
      object: HTMLAttributes<HTMLElementTagNameMap["object"]>;
      picture: HTMLAttributes<HTMLElementTagNameMap["picture"]>;
      source: SourceHTMLAttributes;
      // Scripting
      canvas: HTMLAttributes<HTMLElementTagNameMap["canvas"]>;
      noscript: HTMLAttributes<HTMLElementTagNameMap["noscript"]>;
      script: ScriptHTMLAttributes;
      // Demarcating edits
      del: HTMLAttributes<HTMLElementTagNameMap["del"]>;
      ins: HTMLAttributes<HTMLElementTagNameMap["ins"]>;
      // Table content
      caption: HTMLAttributes<HTMLElementTagNameMap["caption"]>;
      col: ColHTMLAttributes;
      colgroup: ColgroupHTMLAttributes;
      table: TableHTMLAttributes;
      tbody: HTMLAttributes<HTMLElementTagNameMap["tbody"]>;
      td: TdHTMLAttributes;
      tfoot: HTMLAttributes<HTMLElementTagNameMap["tfoot"]>;
      th: ThHTMLAttributes;
      thead: HTMLAttributes<HTMLElementTagNameMap["thead"]>;
      tr: HTMLAttributes<HTMLElementTagNameMap["tr"]>;
      // Forms
      button: ButtonHTMLAttributes;
      datalist: HTMLAttributes<HTMLElementTagNameMap["datalist"]>;
      fieldset: FieldsetHTMLAttributes;
      form: FormHTMLAttributes;
      input: InputHTMLAttributes;
      label: LabelHTMLAttributes;
      legend: HTMLAttributes<HTMLElementTagNameMap["legend"]>;
      meter: MeterHTMLAttributes;
      optgroup: OptgroupHTMLAttributes;
      option: OptionHTMLAttributes;
      output: HTMLAttributes<HTMLElementTagNameMap["output"]>;
      progress: ProgressHTMLAttributes;
      select: SelectHTMLAttributes;
      textarea: TextareaHTMLAttributes;
      // Interactive elements
      details: DetailsHTMLAttributes;
      dialog: DialogHTMLAttributes;
      summary: HTMLAttributes<HTMLElementTagNameMap["summary"]>;
      // Web components
      slot: SlotHTMLAttributes;
      template: HTMLAttributes<HTMLElementTagNameMap["template"]>;
      // Document metadata
      base: HTMLAttributes<HTMLElementTagNameMap["base"]>;
      head: HTMLAttributes<HTMLElementTagNameMap["head"]>;
      link: LinkHTMLAttributes;
      meta: MetaHTMLAttributes;
      style: HTMLAttributes<HTMLElementTagNameMap["style"]>;
      title: HTMLAttributes<HTMLElementTagNameMap["title"]>;
      // Root
      body: HTMLAttributes<HTMLElementTagNameMap["body"]>;
      html: HTMLAttributes<HTMLElementTagNameMap["html"]>;
    }

    interface SVGIntrinsicElements {
      svg: SVGAttributes<SVGElementTagNameMap["svg"]>;
      animate: SVGAttributes<SVGElementTagNameMap["animate"]>;
      animateMotion: SVGAttributes<SVGElementTagNameMap["animateMotion"]>;
      animateTransform: SVGAttributes<SVGElementTagNameMap["animateTransform"]>;
      circle: SVGAttributes<SVGElementTagNameMap["circle"]>;
      clipPath: SVGAttributes<SVGElementTagNameMap["clipPath"]>;
      defs: SVGAttributes<SVGElementTagNameMap["defs"]>;
      desc: SVGAttributes<SVGElementTagNameMap["desc"]>;
      ellipse: SVGAttributes<SVGElementTagNameMap["ellipse"]>;
      feBlend: SVGAttributes<SVGElementTagNameMap["feBlend"]>;
      feColorMatrix: SVGAttributes<SVGElementTagNameMap["feColorMatrix"]>;
      feComposite: SVGAttributes<SVGElementTagNameMap["feComposite"]>;
      feConvolveMatrix: SVGAttributes<SVGElementTagNameMap["feConvolveMatrix"]>;
      feDiffuseLighting: SVGAttributes<SVGElementTagNameMap["feDiffuseLighting"]>;
      feDisplacementMap: SVGAttributes<SVGElementTagNameMap["feDisplacementMap"]>;
      feFlood: SVGAttributes<SVGElementTagNameMap["feFlood"]>;
      feGaussianBlur: SVGAttributes<SVGElementTagNameMap["feGaussianBlur"]>;
      feImage: SVGAttributes<SVGElementTagNameMap["feImage"]>;
      feMerge: SVGAttributes<SVGElementTagNameMap["feMerge"]>;
      feMergeNode: SVGAttributes<SVGElementTagNameMap["feMergeNode"]>;
      feMorphology: SVGAttributes<SVGElementTagNameMap["feMorphology"]>;
      feOffset: SVGAttributes<SVGElementTagNameMap["feOffset"]>;
      feSpecularLighting: SVGAttributes<SVGElementTagNameMap["feSpecularLighting"]>;
      feTile: SVGAttributes<SVGElementTagNameMap["feTile"]>;
      feTurbulence: SVGAttributes<SVGElementTagNameMap["feTurbulence"]>;
      filter: SVGAttributes<SVGElementTagNameMap["filter"]>;
      foreignObject: SVGAttributes<SVGElementTagNameMap["foreignObject"]>;
      g: SVGAttributes<SVGElementTagNameMap["g"]>;
      image: SVGAttributes<SVGElementTagNameMap["image"]>;
      line: SVGAttributes<SVGElementTagNameMap["line"]>;
      linearGradient: SVGAttributes<SVGElementTagNameMap["linearGradient"]>;
      marker: SVGAttributes<SVGElementTagNameMap["marker"]>;
      mask: SVGAttributes<SVGElementTagNameMap["mask"]>;
      metadata: SVGAttributes<SVGElementTagNameMap["metadata"]>;
      mpath: SVGAttributes<SVGElementTagNameMap["mpath"]>;
      path: SVGAttributes<SVGElementTagNameMap["path"]>;
      pattern: SVGAttributes<SVGElementTagNameMap["pattern"]>;
      polygon: SVGAttributes<SVGElementTagNameMap["polygon"]>;
      polyline: SVGAttributes<SVGElementTagNameMap["polyline"]>;
      radialGradient: SVGAttributes<SVGElementTagNameMap["radialGradient"]>;
      rect: SVGAttributes<SVGElementTagNameMap["rect"]>;
      set: SVGAttributes<SVGElementTagNameMap["set"]>;
      stop: SVGAttributes<SVGElementTagNameMap["stop"]>;
      switch: SVGAttributes<SVGElementTagNameMap["switch"]>;
      symbol: SVGAttributes<SVGElementTagNameMap["symbol"]>;
      text: SVGAttributes<SVGElementTagNameMap["text"]>;
      textPath: SVGAttributes<SVGElementTagNameMap["textPath"]>;
      tspan: SVGAttributes<SVGElementTagNameMap["tspan"]>;
      use: SVGAttributes<SVGElementTagNameMap["use"]>;
      view: SVGAttributes<SVGElementTagNameMap["view"]>;
    }

    // innerHTML replaces an element's content, so an HTML element takes it or
    // children, never both.
    type InnerHtmlOrChildren<P> =
      | (P & { innerHTML?: undefined })
      | (P & { innerHTML: MaybeReactive<TrustedHtml>; children?: never });

    // Raw text, code or inert content: innerHTML is never what these mean (PRD-163).
    type NoInnerHtmlTag =
      "script" | "style" | "textarea" | "title" | "iframe" | "noscript" | "template";
    type NoInnerHtml<P> = P & { innerHTML?: never };

    type HTMLElementProps = {
      [K in keyof HTMLIntrinsicElements]: K extends NoInnerHtmlTag
        ? NoInnerHtml<HTMLIntrinsicElements[K]>
        : InnerHtmlOrChildren<HTMLIntrinsicElements[K]>;
    };

    interface IntrinsicElements extends HTMLElementProps, SVGIntrinsicElements {
      // Obsolete raw-text elements, listed only so they refuse innerHTML.
      xmp: NoInnerHtml<HTMLAttributes<HTMLElement>>;
      noembed: NoInnerHtml<HTMLAttributes<HTMLElement>>;
      noframes: NoInnerHtml<HTMLAttributes<HTMLElement>>;
      plaintext: NoInnerHtml<HTMLAttributes<HTMLElement>>;
      // Fallback for custom elements and any tag not listed above. The element
      // type is wide enough that every listed tag, SVG included, still fits it.
      [tag: string]: HTMLAttributes<HTMLElement | SVGElement>;
    }
  }
}
