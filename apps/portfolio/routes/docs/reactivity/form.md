---
title: "form"
---

# form

A form model with per-field validation, nested groups and array fields. Given a server
function as its `action` and rendered with `<Form of>`, it submits, validates and shows its
errors with JavaScript off too.

## API

```ts
function form<F, R>(config: {
  fields: F;
  validateOn?: ValidateOn;
  onSubmit?: (values: { [K in keyof F]: unknown }) => Promise<void> | void;
  // PRD-49: a server function, rpc() in a .server.ts module, taking the form's values
  action?: (values: FormValues<F>) => Promise<R>;
  redirect?: string | ((result: R) => string);
  onSuccess?: (result: R) => Promise<void> | void;
}): FormInstance<F>;

function Form(props: { of: FormInstance<F>; [attribute: string]: unknown }): Node;

/** @deprecated Write bind:value={field}. Kept for one release. */
function bind<T>(field: FormField<T>): { "bind:value": FormField<T> };

type ValidateOn = "blur" | "change" | "submit" | "blur+change";

interface FormField<T> {
  value: T;
  error: string | null;
  touched: boolean;
}
```

Import `form` and `Form` from `@fast/core` or `@fast/core/client`.

`FormInstance<F>` is your field shape plus form-level metadata:

| Member             | Type            | Meaning                                                                 |
| ------------------ | --------------- | ----------------------------------------------------------------------- |
| `form.<field>`     | `FormField<T>`  | One field: `value`, `error`, `touched`, all reactive                    |
| `form.valid`       | `boolean`       | True when every leaf error is null, including nested and array items    |
| `form.submitting`  | `boolean`       | True while `onSubmit` or the action is in flight                        |
| `form.submitError` | `unknown`       | Whatever `onSubmit` or the action threw, or null                        |
| `form.submit()`    | `Promise<void>` | Validates, then calls the action when there is one, else `onSubmit`     |
| `form.reset()`     | `void`          | Restores every field to its initial value and clears errors and touched |

Three kinds of field definition:

```ts
// leaf: anything with a `value` key
{ value: "", validate: (v) => v.length < 3 ? "Too short" : null, validateOn: "blur" }

// array: anything with type: "array"
{ type: "array", initial: [{ label: "" }], fields: { label: { value: "" } } }

// group: a plain object of further definitions, nested arbitrarily deep
{ address: { city: { value: "" }, postcode: { value: "" } } }
```

`validateOn` defaults to `"blur+change"` globally, and a per-field `validateOn` overrides it.

The action options:

| Option      | Meaning                                                                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `action`    | A server function (`rpc()` exported from a `.server.ts` module) that receives the form's values, nested groups as objects and array fields as arrays. Its parameter type is checked against the fields. Given one, `submit()` calls it and not `onSubmit`                            |
| `redirect`  | Where a successful submit goes: a `303` without JavaScript, a client navigation with it. A function receives the action's result and must return a path on this site (anything else becomes `/`). Without it, the same page afresh: a `303` back to it, or `reset()` with JavaScript |
| `onSuccess` | Runs in the browser after the action resolves, before the redirect. Without JavaScript the `303`'s fresh page is the same moment, so it does not run there                                                                                                                           |

`<Form of={f}>` renders `<form method="post" action="<this page's URL>">` with two hidden
inputs, the action's id (`_fast_action`) and the visitor's CSRF token (`_csrf`), then its
children. Any other prop is an attribute of the `<form>`. With JavaScript it intercepts
submit and calls `f.submit()`. An `onSubmit` you pass runs first, and calling
`event.preventDefault()` in it takes the submit over: Fast's does not run; the clicked submit button's `name` and `value` are written to
that field first, as a native post would carry them. Given a form without an action it
renders a plain `<form>` that only intercepts submit.

On a form with an action, `bind:value` and `bind:checked` also render the field's `name`:
`handle`, `address.city` for a nested field, `tags.0.label` for an array item. A `name` you
write yourself is kept. A form without an action renders no names, as before.

### Binding a field to an input

Two way is written, not inferred: `bind:value` and `bind:checked`. Plain `value=` and `checked=` are always one way.

| Written                                | Behaviour               |
| -------------------------------------- | ----------------------- |
| `bind:value={f.name}`                  | two way, sets `touched` |
| `value={f.name.value}`                 | one way, reactive       |
| `value={initialName}`, any plain value | static                  |

The same rule holds for a signal, `bind:value={name}` against `value={name}` or `value={name.peek()}`, and for a store member, `bind:value={draft.handle}` (see [store](/docs/reactivity/store)). Two way binding sets the field's `touched` on input and on blur, which is what `validateOn: "blur"` and `"blur+change"` run on.

`bind:value` takes a `state()` signal, a `form()` field or a `store()` member, on `<input>`, `<textarea>` and `<select>`; `bind:checked` takes the same on `<input>`. Anything else is a compile error that names the file and line: a `compute()`, a `.value` read, a call, an operator, an untracked name such as `props.x`, or `bind:` on a component.

Reads are bare: `{f.name.error}`, `{f.valid}` and `<Show when={f.name.error !== null}>` are live without a `compute()`, because the compiler knows a `form()` result is reactive.

| Control                        | Rule                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| text, textarea, `bind:value`   | two way, string                                                                                                                          |
| `bind:checked` on a checkbox   | two way, boolean                                                                                                                         |
| `type="number"`                | written as the type of the field's current value, so a number field gets numbers                                                         |
| `type="number"`, field cleared | `null` is written, so a number field is typed `number \| null`                                                                           |
| `<select>`                     | two way, string, or a number when the field holds a number                                                                               |
| `<select multiple>`            | binds only to an array; anything else throws, naming `bind:value`                                                                        |
| radio group                    | `bind:checked={field}` on each radio, compared with that radio's `value`; a field value matching no option leaves every radio unselected |

A cleared number field writes `null` because every alternative is worse. `Number("")` is `0`, so naive coercion types a zero into a field the user just emptied. `NaN` poisons every comparison downstream. Keeping the previous value makes the field impossible to clear.

Two shapes are not tracked. A field forwarded as a prop, `<FieldError field={f.name} />` reading `{props.field.error}`, stays static, because `props` is not a name the compiler knows is reactive. So does a destructured field, `const { name } = f`. Write the read yourself in both cases: `{compute(() => props.field.error)}`. That is a constraint of deciding reactivity at compile time rather than a bug: the alternative is a `Computed` for every expression in every `<For>` row.

## Why

Forms are where the reactivity model earns its keep, and where a coarse-grained model hurts most. Every keystroke in one field is a state change, and in a re-render framework that change re-runs the component holding the form, which is usually the component holding all the fields. Controlled inputs in React are the canonical example of paying for a whole subtree to update one character.

Because `form()` is built on per-field signals, typing in `handle` writes to the `handle` text node and its error node, and nothing else in the form is touched. There is no equivalent of `React.memo` on each field, because there is nothing to memoise.

The other thing `form()` buys is that validation timing is a policy rather than a per-field chore. `"blur+change"` means a field validates on blur, and after the first blur it re-validates as you type, which is the behaviour most forms actually want and almost nobody implements by hand. Setting `validateOn: "submit"` for the whole form and overriding one expensive field is a two-word change.

Direction is a keyword rather than something inferred from what you pass. An earlier version bound two way whenever `value=` received something writable. That could not cover a store member, which is usually a plain string or boolean by the time it reaches the element, and it quietly added a write to every `value={name}` already written. With `bind:` the compiler knows a write was asked for, so it can wrap a store member in a box that writes back, and plain `value=` means exactly what it always meant. It is also why `bind()` is deprecated: once `bind:value={field}` sets `touched`, the spread has nothing left to add.

## How to use

```ts
// server/signup.server.ts
import { error, rpc } from "@fast/core/server";
import { z } from "zod";

export const createAccount = rpc(
  z.tuple([z.object({ handle: z.string().min(3), email: z.email() })]),
  async (values) => {
    if (await handleTaken(values.handle)) throw error(409, "That handle is taken.");
    await db.insert(users).values(values);
  },
);
```

```tsx
// routes/signup.tsx
import { Form, form, Show } from "@fast/core";

import { createAccount } from "../server/signup.server";

const signup = form({
  fields: {
    handle: {
      value: "",
      validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
    },
    email: {
      value: "",
      validate: (v: string) => (v.includes("@") ? null : "That is not an email address."),
    },
  },
  action: createAccount,
  redirect: "/welcome",
});

export default function Signup() {
  return (
    <Form of={signup}>
      <input bind:value={signup.handle} />
      <Show when={signup.handle.error !== null}>
        <p className="error">{signup.handle.error}</p>
      </Show>
      <input bind:value={signup.email} />
      <Show when={signup.email.error !== null}>
        <p className="error">{signup.email.error}</p>
      </Show>
      <Show when={signup.submitError !== null}>
        <p className="error">
          {signup.submitError instanceof Error ? signup.submitError.message : ""}
        </p>
      </Show>
      <button disabled={signup.submitting}>Create account</button>
    </Form>
  );
}
```

`submit()` validates first and resolves either way, so check `form.submitError` rather than expecting it to throw.

Validators are synchronous and return a string or null. For an async check, such as "is this handle taken", do it in the action (throw `error(409, "...")`) or in a separate `query()`, and write the result into `field.error` yourself.

### Without JavaScript

The same form works with JavaScript off, failed to load, or broken by an extension:

| Step          | What happens                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The post      | `<Form>` posts the page, form-encoded, with the action id and the CSRF token                                                                                                                                                                                                                                                                                                                          |
| Refused first | A missing or wrong CSRF token is a `403` and a body over `security.bodyLimit` a `413`, before anything reads it. An id that names no registered server function is a `400` before any app code runs                                                                                                                                                                                                   |
| Decoding      | Each field from its `name`, typed by its initial value: a string as posted, a number as a number (an empty one is `null`; anything but a finite decimal, such as `Infinity` or `0x10`, is the field error "Enter a number." and a `422`), a boolean true when present (a checkbox posts only when checked), an array of every value posted under the name. Only the names the fields declare are read |
| Invalid       | The same validators the browser runs. Any failure re-renders the page with status `422`: the posted values in the inputs, each error where the client would show it. The action does not run                                                                                                                                                                                                          |
| The action    | Called once, with `Fast.server` set from the request. Issues from its argument schema land on the fields they name (`422`); any other thrown `Error` re-renders with `submitError` (`400`). Under `fast start` an unexpected error shows a generic message, as `/__fast/rpc` does; `error(status, message)` keeps its message                                                                         |
| Success       | A `303` to `redirect`, or to the same page. Post, redirect, get: a reload asks for the page again and never posts twice                                                                                                                                                                                                                                                                               |

The re-render is the visitor's own: on a `static`, `isr` or `ppr` page the post is answered
by a fresh server render, sent `private, no-store`, and nothing it shows reaches a cache. A
page that renders `<Form>` carries a CSRF token, so it is never shared or compressed, and a
`static` page holding one is rendered per request rather than at build. When the re-render
loads JavaScript after all, the form starts from what was posted rather than wiping it.

A form that should keep working without JavaScript needs its data on the server too: a
`loader`, or a module-level `query()`, which the server awaits.

## Compared with

|                         | Fast                                                  | Next.js (React)                                           | Astro                                    | TanStack Start                  |
| ----------------------- | ----------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------- | ------------------------------- |
| Built in                | `form()` in core                                      | None. React Hook Form or Formik                           | None. HTML forms, or an island's library | TanStack Form, separate package |
| Cost of a keystroke     | One text node                                         | A component re-render, unless you use uncontrolled inputs | Native, or the island's cost             | A component re-render           |
| Validation timing       | `validateOn` policy, per form or per field            | Library-specific                                          |                                          | Per field                       |
| Nested and array fields | Built in                                              | React Hook Form's `useFieldArray`                         |                                          | Built in                        |
| Progressive enhancement | Yes: `<Form of>` with a server function as the action | Yes, via Server Actions on a plain `<form>`               | Yes, this is Astro's default             | Partial                         |

Next's Server Actions let a `<form action={fn}>` submit before any JavaScript loads, and
Astro's default is a plain HTML form posting to an endpoint. Fast's `<Form of>` does the same
from the form model you already wrote: the server decodes the post by each field's type and
runs the very validators the browser runs, so a no-JS visitor gets the same errors in the
same places, then a `303` like any well-behaved form post. What it does not do yet: file
uploads, async validators on the server path beyond what the action checks, and optimistic
UI.

React Hook Form's answer to the re-render cost is to keep inputs uncontrolled and read them via refs, which works well and is a workaround for the model rather than a property of it. Fast gets controlled inputs at uncontrolled cost because a keystroke was never going to re-render anything.

## Examples

Nested groups:

```tsx
const profile = form({
  fields: {
    displayName: { value: "" },
    address: {
      city: { value: "", validate: (v: string) => (v ? null : "Required") },
      postcode: { value: "" },
    },
  },
});

<input bind:value={profile.address.city} />;
```

An array field, with items added at runtime:

```tsx
const poll = form({
  fields: {
    question: { value: "" },
    options: {
      type: "array",
      initial: [{ label: "" }, { label: "" }],
      fields: { label: { value: "", validate: (v: string) => (v ? null : "Required") } },
    },
  },
});
```

`poll.valid` is false while any option label is empty, because array item errors count toward form validity.

Per-field validation timing, where one expensive check is deferred to submit:

```tsx
const f = form({
  validateOn: "blur+change",
  fields: {
    handle: { value: "", validate: cheapCheck },
    coupon: { value: "", validate: expensiveCheck, validateOn: "submit" },
  },
});
```

A number field, a multiple select and a radio group:

```tsx
const prefs = form({
  fields: {
    age: { value: null as number | null },
    colours: { value: [] as string[] },
    size: { value: "m" },
  },
});

<input type="number" bind:value={prefs.age} />
<select multiple bind:value={prefs.colours}>
  <option value="red">Red</option>
  <option value="blue">Blue</option>
</select>
<input type="radio" name="size" value="s" bind:checked={prefs.size} />
<input type="radio" name="size" value="m" bind:checked={prefs.size} />
```

`bind()` still works for one release, as a spread of `bind:value={field}`. Replace `{...bind(f.name)}` with `bind:value={f.name}`.

Reset after a successful submit:

```ts
async onSubmit(values) {
  await post("/api/riffs", values);
  draft.reset();
}
```

A form with an action whose list is on the same page. `onSuccess` refetches it with
JavaScript; without, the `303` back to the page renders it fresh:

```tsx
export const todos = query(() => listTodos(), { key: "todos" });

const draft = form({
  fields: { title: { value: "", validate: (v: string) => (v.trim() ? null : "Required") } },
  action: addTodo,
  onSuccess: () => {
    todos.refetch();
  },
});

<Form of={draft}>
  <input bind:value={draft.title} />
  <button>Add</button>
</Form>;
```

Two submit buttons choosing a value, and a redirect built from the action's result:

```tsx
const article = form({
  fields: {
    title: { value: "" },
    status: { value: "draft" as "draft" | "published" },
  },
  action: createArticle, // returns { slug, status }
  redirect: (saved) => (saved.status === "published" ? `/articles/${saved.slug}` : "/drafts"),
});

<Form of={article}>
  <input bind:value={article.title} />
  <button name="status" value="published">
    Publish
  </button>
  <button name="status" value="draft">
    Save draft
  </button>
</Form>;
```
