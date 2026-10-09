// Fast JSX runtime — used when TypeScript's `jsxImportSource` is set to "@fast/core".
// TypeScript's react-jsx transform compiles:
//   <div>hello</div>            → jsx('div', { children: 'hello' })
//   <div>a{s.value}b</div>      → jsxs('div', { children: ['a', compute(() => s.value), 'b'] })
//
// After our compiler transform (PRD-04), all reactive expressions are already
// wrapped in compute() before reaching the jsx-runtime.

import { Fragment, h } from "./dom/h";

export { Fragment };

type Props = Record<string, unknown> & { children?: unknown };
type Tag = string | ((props: Record<string, unknown>) => Node);

// jsx — used by TS for elements with zero or one child. The automatic runtime
// passes `key` as a separate 3rd argument (not in props); forward it into props
// so h() can record it (<For> keyed reconciliation + data-fast-key for hydration).
export function jsx(type: Tag, { children, ...props }: Props, key?: unknown): Node {
  if (key !== undefined) (props as Record<string, unknown>).key = key;
  if (children === undefined) return h(type, props as Record<string, unknown>);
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
    interface SyntheticEventHandlers {
      /** Fires only when the input value actually changes (differs from previous). */
      onValueChange?: (value: string) => void;
      /** Fires after the user stops typing for a configurable delay (default 300ms). */
      onDebouncedChange?: (value: string) => void;
      /**
       * Fires once after rapid clicks settle.
       * Pass a tuple [handler, delayMs] to customise the delay:
       *   onDebouncedClick={[fn, 500]}
       */
      onDebouncedClick?: ((event: MouseEvent) => void) | [(event: MouseEvent) => void, number];
      /** Fires when a click lands outside this element's subtree. */
      onClickOutside?: (event: Event) => void;
      /** Fires via IntersectionObserver when the element enters the viewport. */
      onVisible?: (entry: IntersectionObserverEntry) => void;
      /** Fires via IntersectionObserver when the element leaves the viewport. */
      onHidden?: (entry: IntersectionObserverEntry) => void;
      /** Fires via ResizeObserver when the element's size changes. */
      onResize?: (entry: ResizeObserverEntry) => void;
      /** Fires when focus enters this element's subtree (fires once, not per child). */
      onFocusWithin?: (event: FocusEvent) => void;
      /** Fires when focus leaves this element's subtree entirely. */
      onBlurWithin?: (event: FocusEvent) => void;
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
    interface DOMEventHandlers {
      onClick?: (event: MouseEvent) => void;
      onDblClick?: (event: MouseEvent) => void;
      onMouseDown?: (event: MouseEvent) => void;
      onMouseUp?: (event: MouseEvent) => void;
      onMouseMove?: (event: MouseEvent) => void;
      onMouseEnter?: (event: MouseEvent) => void;
      onMouseLeave?: (event: MouseEvent) => void;
      onMouseOver?: (event: MouseEvent) => void;
      onMouseOut?: (event: MouseEvent) => void;
      onContextMenu?: (event: MouseEvent) => void;
      onKeyDown?: (event: KeyboardEvent) => void;
      onKeyUp?: (event: KeyboardEvent) => void;
      /** @deprecated Use onKeyDown or onKeyUp instead. */
      onKeyPress?: (event: KeyboardEvent) => void;
      onFocus?: (event: FocusEvent) => void;
      onBlur?: (event: FocusEvent) => void;
      onChange?: (event: Event) => void;
      onInput?: (event: InputEvent) => void;
      onSubmit?: (event: SubmitEvent) => void;
      onReset?: (event: Event) => void;
      onScroll?: (event: Event) => void;
      onWheel?: (event: WheelEvent) => void;
      onPointerDown?: (event: PointerEvent) => void;
      onPointerUp?: (event: PointerEvent) => void;
      onPointerMove?: (event: PointerEvent) => void;
      onPointerEnter?: (event: PointerEvent) => void;
      onPointerLeave?: (event: PointerEvent) => void;
      onPointerOver?: (event: PointerEvent) => void;
      onPointerOut?: (event: PointerEvent) => void;
      onPointerCancel?: (event: PointerEvent) => void;
      onTouchStart?: (event: TouchEvent) => void;
      onTouchEnd?: (event: TouchEvent) => void;
      onTouchMove?: (event: TouchEvent) => void;
      onTouchCancel?: (event: TouchEvent) => void;
      onDragStart?: (event: DragEvent) => void;
      onDrag?: (event: DragEvent) => void;
      onDragEnd?: (event: DragEvent) => void;
      onDragEnter?: (event: DragEvent) => void;
      onDragLeave?: (event: DragEvent) => void;
      onDragOver?: (event: DragEvent) => void;
      onDrop?: (event: DragEvent) => void;
      onLoad?: (event: Event) => void;
      onError?: (event: Event) => void;
      onAnimationStart?: (event: AnimationEvent) => void;
      onAnimationEnd?: (event: AnimationEvent) => void;
      onAnimationIteration?: (event: AnimationEvent) => void;
      onTransitionEnd?: (event: TransitionEvent) => void;
      onTransitionStart?: (event: TransitionEvent) => void;
      onSelect?: (event: Event) => void;
      onCopy?: (event: ClipboardEvent) => void;
      onCut?: (event: ClipboardEvent) => void;
      onPaste?: (event: ClipboardEvent) => void;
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
    interface HTMLAttributes
      extends DOMEventHandlers, SyntheticEventHandlers, LifecycleEventHandlers, AriaAttributes {
      // Framework metadata — not written to the DOM
      children?: unknown;
      key?: unknown;
      // Global HTML attributes
      id?: MaybeReactive<string>;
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
      // Catch-all for data-* attributes and any unknown attributes
      [key: string]: unknown;
    }

    // ---------------------------------------------------------------------------
    // Element-specific attribute interfaces
    // ---------------------------------------------------------------------------

    interface AnchorHTMLAttributes extends HTMLAttributes {
      href?: MaybeReactive<string>;
      target?: MaybeReactive<"_blank" | "_self" | "_parent" | "_top" | string>;
      rel?: MaybeReactive<string>;
      download?: MaybeReactive<string | boolean>;
      hreflang?: MaybeReactive<string>;
      media?: MaybeReactive<string>;
      ping?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      // Fast SPA navigation props — not written to the DOM
      "data-active"?: string;
      prefetch?: boolean;
    }

    interface ButtonHTMLAttributes extends HTMLAttributes {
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

    interface InputHTMLAttributes extends HTMLAttributes {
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

    interface SelectHTMLAttributes extends HTMLAttributes {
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

    interface TextareaHTMLAttributes extends HTMLAttributes {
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

    interface FormHTMLAttributes extends HTMLAttributes {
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

    interface ImageHTMLAttributes extends HTMLAttributes {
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

    interface LabelHTMLAttributes extends HTMLAttributes {
      /** Preferred camelCase alias for the `for` attribute. */
      htmlFor?: MaybeReactive<string>;
      for?: MaybeReactive<string>;
      form?: MaybeReactive<string>;
    }

    interface ScriptHTMLAttributes extends HTMLAttributes {
      async?: MaybeReactive<boolean>;
      crossorigin?: MaybeReactive<string>;
      defer?: MaybeReactive<boolean>;
      integrity?: MaybeReactive<string>;
      nomodule?: MaybeReactive<boolean>;
      referrerpolicy?: MaybeReactive<ReferrerPolicy>;
      src?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
    }

    interface LinkHTMLAttributes extends HTMLAttributes {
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

    interface MetaHTMLAttributes extends HTMLAttributes {
      charset?: MaybeReactive<string>;
      content?: MaybeReactive<string>;
      "http-equiv"?: MaybeReactive<string>;
      name?: MaybeReactive<string>;
      media?: MaybeReactive<string>;
    }

    interface TableHTMLAttributes extends HTMLAttributes {
      cellpadding?: MaybeReactive<string | number>;
      cellspacing?: MaybeReactive<string | number>;
      summary?: MaybeReactive<string>;
    }

    interface TdHTMLAttributes extends HTMLAttributes {
      colspan?: MaybeReactive<number>;
      headers?: MaybeReactive<string>;
      rowspan?: MaybeReactive<number>;
    }

    interface ThHTMLAttributes extends HTMLAttributes {
      abbr?: MaybeReactive<string>;
      colspan?: MaybeReactive<number>;
      headers?: MaybeReactive<string>;
      rowspan?: MaybeReactive<number>;
      scope?: MaybeReactive<"col" | "colgroup" | "row" | "rowgroup">;
    }

    interface IframeHTMLAttributes extends HTMLAttributes {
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

    interface VideoHTMLAttributes extends HTMLAttributes {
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

    interface AudioHTMLAttributes extends HTMLAttributes {
      autoplay?: MaybeReactive<boolean>;
      controls?: MaybeReactive<boolean>;
      crossorigin?: MaybeReactive<"anonymous" | "use-credentials" | "">;
      loop?: MaybeReactive<boolean>;
      muted?: MaybeReactive<boolean>;
      preload?: MaybeReactive<"none" | "metadata" | "auto" | "">;
      src?: MaybeReactive<string>;
    }

    interface SourceHTMLAttributes extends HTMLAttributes {
      height?: MaybeReactive<number | string>;
      media?: MaybeReactive<string>;
      sizes?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srcset?: MaybeReactive<string>;
      type?: MaybeReactive<string>;
      width?: MaybeReactive<number | string>;
    }

    interface TrackHTMLAttributes extends HTMLAttributes {
      default?: MaybeReactive<boolean>;
      kind?: MaybeReactive<"subtitles" | "captions" | "descriptions" | "chapters" | "metadata">;
      label?: MaybeReactive<string>;
      src?: MaybeReactive<string>;
      srclang?: MaybeReactive<string>;
    }

    interface OptionHTMLAttributes extends HTMLAttributes {
      disabled?: MaybeReactive<boolean>;
      label?: MaybeReactive<string>;
      selected?: MaybeReactive<boolean>;
      value?: MaybeReactive<string | number | readonly string[]>;
    }

    interface OptgroupHTMLAttributes extends HTMLAttributes {
      disabled?: MaybeReactive<boolean>;
      label?: MaybeReactive<string>;
    }

    interface FieldsetHTMLAttributes extends HTMLAttributes {
      disabled?: MaybeReactive<boolean>;
      form?: MaybeReactive<string>;
      name?: MaybeReactive<string>;
    }

    interface DetailsHTMLAttributes extends HTMLAttributes {
      open?: MaybeReactive<boolean>;
      name?: MaybeReactive<string>;
    }

    interface DialogHTMLAttributes extends HTMLAttributes {
      open?: MaybeReactive<boolean>;
    }

    interface ColHTMLAttributes extends HTMLAttributes {
      span?: MaybeReactive<number>;
      width?: MaybeReactive<number | string>;
    }

    interface ColgroupHTMLAttributes extends HTMLAttributes {
      span?: MaybeReactive<number>;
    }

    interface OlHTMLAttributes extends HTMLAttributes {
      reversed?: MaybeReactive<boolean>;
      start?: MaybeReactive<number>;
      type?: MaybeReactive<"1" | "a" | "A" | "i" | "I">;
    }

    interface LiHTMLAttributes extends HTMLAttributes {
      value?: MaybeReactive<number>;
    }

    interface BlockquoteHTMLAttributes extends HTMLAttributes {
      cite?: MaybeReactive<string>;
    }

    interface TimeHTMLAttributes extends HTMLAttributes {
      datetime?: MaybeReactive<string>;
    }

    interface DataHTMLAttributes extends HTMLAttributes {
      value?: MaybeReactive<string | readonly string[] | number>;
    }

    interface MeterHTMLAttributes extends HTMLAttributes {
      form?: MaybeReactive<string>;
      high?: MaybeReactive<number>;
      low?: MaybeReactive<number>;
      max?: MaybeReactive<number | string>;
      min?: MaybeReactive<number | string>;
      optimum?: MaybeReactive<number>;
      value?: MaybeReactive<string | readonly string[] | number>;
    }

    interface ProgressHTMLAttributes extends HTMLAttributes {
      max?: MaybeReactive<number | string>;
      value?: MaybeReactive<string | number>;
    }

    interface SlotHTMLAttributes extends HTMLAttributes {
      name?: MaybeReactive<string>;
    }

    // SVG — broad catch-all since SVG has hundreds of attributes
    interface SVGAttributes
      extends DOMEventHandlers, SyntheticEventHandlers, LifecycleEventHandlers {
      children?: unknown;
      key?: unknown;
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
      // Catch-all for remaining SVG attributes
      [key: string]: unknown;
    }

    // ---------------------------------------------------------------------------
    // IntrinsicElements — maps JSX tag names to their attribute interfaces.
    // ---------------------------------------------------------------------------
    interface IntrinsicElements {
      // Content sectioning
      address: HTMLAttributes;
      article: HTMLAttributes;
      aside: HTMLAttributes;
      footer: HTMLAttributes;
      header: HTMLAttributes;
      h1: HTMLAttributes;
      h2: HTMLAttributes;
      h3: HTMLAttributes;
      h4: HTMLAttributes;
      h5: HTMLAttributes;
      h6: HTMLAttributes;
      hgroup: HTMLAttributes;
      main: HTMLAttributes;
      nav: HTMLAttributes;
      section: HTMLAttributes;
      search: HTMLAttributes;
      // Text content
      blockquote: BlockquoteHTMLAttributes;
      dd: HTMLAttributes;
      div: HTMLAttributes;
      dl: HTMLAttributes;
      dt: HTMLAttributes;
      figcaption: HTMLAttributes;
      figure: HTMLAttributes;
      hr: HTMLAttributes;
      li: LiHTMLAttributes;
      menu: HTMLAttributes;
      ol: OlHTMLAttributes;
      p: HTMLAttributes;
      pre: HTMLAttributes;
      ul: HTMLAttributes;
      // Inline text semantics
      a: AnchorHTMLAttributes;
      abbr: HTMLAttributes;
      b: HTMLAttributes;
      bdi: HTMLAttributes;
      bdo: HTMLAttributes;
      br: HTMLAttributes;
      cite: HTMLAttributes;
      code: HTMLAttributes;
      data: DataHTMLAttributes;
      dfn: HTMLAttributes;
      em: HTMLAttributes;
      i: HTMLAttributes;
      kbd: HTMLAttributes;
      mark: HTMLAttributes;
      q: HTMLAttributes;
      rp: HTMLAttributes;
      rt: HTMLAttributes;
      ruby: HTMLAttributes;
      s: HTMLAttributes;
      samp: HTMLAttributes;
      small: HTMLAttributes;
      span: HTMLAttributes;
      strong: HTMLAttributes;
      sub: HTMLAttributes;
      sup: HTMLAttributes;
      time: TimeHTMLAttributes;
      u: HTMLAttributes;
      var: HTMLAttributes;
      wbr: HTMLAttributes;
      // Image and multimedia
      area: HTMLAttributes;
      audio: AudioHTMLAttributes;
      img: ImageHTMLAttributes;
      map: HTMLAttributes;
      track: TrackHTMLAttributes;
      video: VideoHTMLAttributes;
      // Embedded content
      embed: HTMLAttributes;
      iframe: IframeHTMLAttributes;
      object: HTMLAttributes;
      picture: HTMLAttributes;
      source: SourceHTMLAttributes;
      // Scripting
      canvas: HTMLAttributes;
      noscript: HTMLAttributes;
      script: ScriptHTMLAttributes;
      // Demarcating edits
      del: HTMLAttributes;
      ins: HTMLAttributes;
      // Table content
      caption: HTMLAttributes;
      col: ColHTMLAttributes;
      colgroup: ColgroupHTMLAttributes;
      table: TableHTMLAttributes;
      tbody: HTMLAttributes;
      td: TdHTMLAttributes;
      tfoot: HTMLAttributes;
      th: ThHTMLAttributes;
      thead: HTMLAttributes;
      tr: HTMLAttributes;
      // Forms
      button: ButtonHTMLAttributes;
      datalist: HTMLAttributes;
      fieldset: FieldsetHTMLAttributes;
      form: FormHTMLAttributes;
      input: InputHTMLAttributes;
      label: LabelHTMLAttributes;
      legend: HTMLAttributes;
      meter: MeterHTMLAttributes;
      optgroup: OptgroupHTMLAttributes;
      option: OptionHTMLAttributes;
      output: HTMLAttributes;
      progress: ProgressHTMLAttributes;
      select: SelectHTMLAttributes;
      textarea: TextareaHTMLAttributes;
      // Interactive elements
      details: DetailsHTMLAttributes;
      dialog: DialogHTMLAttributes;
      summary: HTMLAttributes;
      // Web components
      slot: SlotHTMLAttributes;
      template: HTMLAttributes;
      // Document metadata
      base: HTMLAttributes;
      head: HTMLAttributes;
      link: LinkHTMLAttributes;
      meta: MetaHTMLAttributes;
      style: HTMLAttributes;
      title: HTMLAttributes;
      // Root
      body: HTMLAttributes;
      html: HTMLAttributes;
      // SVG
      svg: SVGAttributes;
      animate: SVGAttributes;
      animateMotion: SVGAttributes;
      animateTransform: SVGAttributes;
      circle: SVGAttributes;
      clipPath: SVGAttributes;
      defs: SVGAttributes;
      desc: SVGAttributes;
      ellipse: SVGAttributes;
      feBlend: SVGAttributes;
      feColorMatrix: SVGAttributes;
      feComposite: SVGAttributes;
      feConvolveMatrix: SVGAttributes;
      feDiffuseLighting: SVGAttributes;
      feDisplacementMap: SVGAttributes;
      feFlood: SVGAttributes;
      feGaussianBlur: SVGAttributes;
      feImage: SVGAttributes;
      feMerge: SVGAttributes;
      feMergeNode: SVGAttributes;
      feMorphology: SVGAttributes;
      feOffset: SVGAttributes;
      feSpecularLighting: SVGAttributes;
      feTile: SVGAttributes;
      feTurbulence: SVGAttributes;
      filter: SVGAttributes;
      foreignObject: SVGAttributes;
      g: SVGAttributes;
      image: SVGAttributes;
      line: SVGAttributes;
      linearGradient: SVGAttributes;
      marker: SVGAttributes;
      mask: SVGAttributes;
      metadata: SVGAttributes;
      mpath: SVGAttributes;
      path: SVGAttributes;
      pattern: SVGAttributes;
      polygon: SVGAttributes;
      polyline: SVGAttributes;
      radialGradient: SVGAttributes;
      rect: SVGAttributes;
      set: SVGAttributes;
      stop: SVGAttributes;
      switch: SVGAttributes;
      symbol: SVGAttributes;
      text: SVGAttributes;
      textPath: SVGAttributes;
      tspan: SVGAttributes;
      use: SVGAttributes;
      view: SVGAttributes;
      // Fallback for custom elements and any tag not listed above
      [tag: string]: HTMLAttributes;
    }
  }
}
