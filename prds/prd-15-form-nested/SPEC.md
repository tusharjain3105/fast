# PRD-15: form() Primitive — Nested + Array Fields

## Overview
Extends `form()` to support nested object fields and dynamic array fields. Nested fields mirror the object structure with reactive access at each level. Array fields support add, remove, and move operations with per-item reactive state.

## API Design

```ts
const profile = form({
  fields: {
    name: { value: '' },
    address: {
      city: { value: '' },
      zip: { value: '' }
    },
    contacts: {
      type: 'array',
      initial: [{ name: '', email: '' }],
      fields: {
        name: { value: '' },
        email: { value: '', validate: isEmail }
      }
    }
  }
})

// Nested access
profile.address.city.value   // string
profile.address.city.error   // string | null

// Array access
profile.contacts[0].name.value
profile.contacts.add({ name: 'Alice', email: 'alice@ex.com' })
profile.contacts.remove(0)
profile.contacts.move(0, 2)

// Array-level validation state
profile.contacts.valid        // bool — all items' all fields valid
profile.contacts.length       // reactive count
```

## Behaviour
- Nested field objects are recursively processed by `form()` — each leaf `{ value, validate }` becomes a field store
- Access path mirrors the definition structure: `form.address.city.value` not `form.fields.address.fields.city.value`
- Array fields maintain an ordered list of field-group stores; each item mirrors the `fields` definition
- `add(initialValues?)` appends a new field group using `fields` defaults overridden by provided values
- `remove(index)` removes the item at the given index; remaining items reindex reactively
- `move(from, to)` reorders items without recreating their stores
- Deep validation in `submit()` traverses all nesting levels and array items; errors propagate to correct field path

## Constraints
- Array item stores are stable — `move()` and reordering do not recreate field stores (identity preserved)
- Array fields cannot themselves contain nested array fields (max one level of array nesting)
- `add()` without arguments uses all field `value` defaults from the `fields` definition
- `form.contacts.length` is a reactive `compute()` — subscribing to it re-renders when items are added/removed
- TypeScript: nested and array field types are fully inferred from the field definition structure

## Relationships
- form() core (PRD-14) provides the field store primitives that nested/array fields compose
- store() (PRD-02) backs each nested field and each array item's field group
- compute() (PRD-03) backs the `valid` and `length` derived states on array fields
- bind directive (PRD-14) works on nested fields — `bind={form.address.city}` is valid
