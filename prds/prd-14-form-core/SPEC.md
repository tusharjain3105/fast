# PRD-14: form() Primitive — Core

## Overview
`form()` is a first-class primitive for managing form state. It accepts field definitions with initial values and validators, returns a reactive store with per-field and form-level state. The `bind` directive provides two-way binding between form fields and input elements.

## API Design

```ts
const login = form({
  fields: {
    email: {
      value: '',
      validate: (v) => isEmail(v) ? null : 'Invalid email'
    },
    password: {
      value: '',
      validate: (v) => v.length >= 8 ? null : 'Min 8 characters'
    }
  },
  validateOn: 'blur+change',
  onSubmit: async (values) => {
    await loginUser(values)
  }
})

// Per-field state
login.email.value   // current input value
login.email.error   // validation error string | null
login.email.touched // bool — user has interacted
login.email.dirty   // bool — value differs from initial

// Form-level state
login.valid         // bool — all fields pass validation
login.submitting    // bool — onSubmit in progress

// Actions
login.submit()      // validates then calls onSubmit
login.reset()       // restore all fields to initial values
```

```tsx
// bind directive
<input bind={login.email} type="email" />
// compiler transforms to:
<input
  value={login.email.value}
  onValueChange={(v) => login.email.value = v}
/>
```

## Behaviour
- Each field is a reactive `store()` with `{ value, error, touched, dirty }` fields
- `validateOn` controls when validation runs per field: `'blur'`, `'change'`, `'submit'`, `'blur+change'`
- `valid` is a `compute()` derived from all field `error` values — true when all are null
- `submit()` runs all validators, blocks if invalid, sets `submitting: true`, calls `onSubmit(values)`, then sets `submitting: false`
- `onSubmit` receives a clean `values` object: `{ email: '...', password: '...' }` — not the field store objects
- `reset()` restores all fields to `initial` values and clears `error`, `touched`, `dirty`

## Constraints
- Field names must be valid JavaScript identifiers (compile-time check)
- `validate` function is synchronous — async validation is not supported in core (extension in PRD-15)
- `submitting: true` disables re-submission until `onSubmit` resolves or rejects
- Validation errors from `onSubmit` (thrown errors) are available on `login.submitError`, not per-field

## Relationships
- store() (PRD-02) backs each field and the form-level state
- compute() (PRD-03) backs the `valid` derived field
- Synthetic Events (PRD-07) `onValueChange` is used by the `bind` directive to track input changes
- Nested and array field support is covered in PRD-15
