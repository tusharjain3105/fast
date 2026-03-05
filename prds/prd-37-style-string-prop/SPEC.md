# PRD-37: String-based `style` Prop Support

## Why String Styles Aren't Supported Today

String styles were **never explicitly removed** — they were never explicitly added.

When the object-style branch was introduced in `h.ts`, a type guard was added:

```ts
} else if (key === "style" && typeof value === "object" && value !== null) {
  Object.assign(el.style, value);  // browser
  // or: camelCase → kebab-case serialisation in SSR
}
```

This guard handles object styles correctly in both modes. A string value like `"color:red"` simply falls through to the **generic attribute branch**:

```ts
} else {
  el.setAttribute(key, String(value));  // browser
  // or: attrStr += ` key="value"` in SSR
}
```

That branch does technically produce a valid `style` attribute in the HTML output and a valid `setAttribute("style", …)` call in the browser — so string styles *accidentally work* today, but:

1. There is no **explicit code path** for them.
2. The behaviour is **undocumented and untested**.
3. The TypeScript JSX types (`CSSProperties`) only allow objects, so passing a string raises a compile error.
4. There is no **validation** — an invalid style string is silently accepted.
5. Reactive string styles that depend on a `state()` or `compute()` value have no special handling and are not tracked correctly when the value changes (the generic `setAttribute` path is called only once at creation, not on signal changes).

## Overview

Add first-class support for the string format of the `style` prop alongside the existing object format. Both representations are valid in the HTML spec and are used regularly in:

- **Copy-pasted HTML** — designers often write `style="color:red"` and paste it into component templates
- **Dynamic CSS variables** — `style={\`--color: \${theme.primary}\`}` is concise and idiomatic
- **Third-party template output** — libraries that emit raw HTML attribute strings
- **Inline overrides** — rapid prototyping where a one-off declaration is cleaner than an object

## API

```tsx
// Object style — existing, unchanged
<div style={{ color: "red", fontSize: "16px" }} />

// String style — new
<div style="color:red;font-size:16px" />

// Reactive string style — new
const color = state("red");
<div style={`color:${color.value}`} />
```

Both formats produce identical DOM and HTML output. The choice is purely aesthetic — no runtime cost difference.

## Behaviour

### SSR mode (`_hSSR`)

| Input | Output |
|---|---|
| Object `{ color: "red" }` | `style="color:red"` (existing: camelCase → kebab) |
| String `"color:red"` | `style="color:red"` (new: sanitised and emitted as-is) |

The string value is passed through `escapeAttr()` to prevent HTML injection before being written into the attribute.

### Browser mode (`_hBrowser`)

| Input | Behaviour |
|---|---|
| Object `{ color: "red" }` | `Object.assign(el.style, value)` (existing) |
| String `"color:red"` | `el.setAttribute("style", value)` (new: explicit path) |

Using `setAttribute` is intentional for string styles — it replaces the entire `style` attribute in one call, which matches the semantics of `style="..."` in HTML. This is distinct from the object path which merges individual properties.

### TypeScript

The JSX `style` prop type is widened from `CSSProperties` to `CSSProperties | string`:

```ts
// Before
style?: Partial<CSSStyleDeclaration>;

// After
style?: Partial<CSSStyleDeclaration> | string;
```

## Constraints

- String styles must be sanitised through `escapeAttr()` before SSR output to prevent HTML injection.
- An empty string `style=""` is valid and must be handled without error.
- The object format must continue to work exactly as before — no regressions.
- Reactive string styles (e.g., `style={compute(() => \`color:\${color.value}\`)}`) are handled by the existing `compute()` + `withTracking` machinery; no special case is needed beyond ensuring the string path is reached on each update.

## Relationships

- `h.ts` — both the SSR (`_hSSR`) and browser (`_hBrowser`) prop-handling branches need updating.
- JSX type declarations (`jsx-runtime.ts` / stubs) — the `style` prop type union must be widened.
- `h.test.ts` — new tests for string style in both SSR and browser modes.
