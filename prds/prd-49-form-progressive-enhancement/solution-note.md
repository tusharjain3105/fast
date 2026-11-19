# PRD-49 solution note

## What shipped

- `form({ fields, action, redirect })` with an `rpc()` server function as `action`, and `<Form of={f}>`, which renders `<form method="post" action="<page URL>">` with hidden `_fast_action` and `_csrf` inputs. `bind:` on a field inside renders its `name` (`handle`, `address.city`, `tags.0.label`); a `name` written by hand is kept.
- Without JavaScript: body limit, then CSRF, then the action id. The page is rendered for the poster's own request to find the form, fields are decoded by the type of their initial value, validators run, and the answer is a 422 re-render with values and errors, a 303 to `redirect` or the same page, or a 400 re-render with `submitError` when the action throws. Schema issues from the action land on their fields (422). Static, ISR and PPR pages answer a post with a fresh render, `private, no-store`, never cached or compressed.
- With JavaScript: client validation as before, then the same action over RPC, no page load. A form without `action` and without `<Form>` behaves as before (the off switch).
- Docs: `docs/reactivity/form.mdx`, `docs/server/server-functions.mdx`; the two form lines left `docs/README.md` known gaps. `apps/starters/blog` (new article page) and the create-fast templates use `<Form>` and an action.

## Decided

PM, not asked (implementer proposals the PRD did not cover, accepted on review, 2026-11-06):
- `redirect` may be a function of the action's result; the result must be a path on this site, anything else becomes `/`.
- `onSuccess` runs in the browser after the action succeeds (for a refetch with JavaScript).
- The clicked submit button's `name=value` is posted with JavaScript too, as a native post carries it.
- With JavaScript and no `redirect`, a successful submit calls `reset()`, matching the fresh page a no-JS 303 gives.
- Field names and the action id input render only on forms with an `action`.
- Under `fast start` an unexpected action error shows the generic message, as `/__fast/rpc` does; `error(status, message)` keeps its message.
- A no-JS post runs the page's middleware chain, not the server function's.
- If JavaScript loads on a 422 page, the form starts from the posted values and errors.
- A user `onSubmit` on `<Form>` runs first; `preventDefault()` there skips Fast's submit.
- Number fields accept finite decimals only (as JSON would carry); anything else is the field error "Enter a number." (422).

## What running it found

- Review: the first version kept the newest render's `validate` and `redirect` closures per page and action id, so a definition that closed over request data could run one visitor's closures for another's post. A post now renders the page for the poster's own request; a saved definition is reused only when the same `form()` instance appeared for two different requests (module-level). An action id not on the page costs one render, then 400. In `fast dev`, and for forms made inside a component, every post pays one extra render.
- Behaviour change: a form-encoded POST to a page with no POST handler is now CSRF-checked (403 without a token, was 405), and is parsed up to the body limit before the 405. `onSubmit` values for array fields are arrays (were `{}`, a bug). `form` and `Form` are exported from `@fast/core/client`.
- Pre-existing, not from this PRD: on `main` the standalone server bundle (`bun .fast/dist/server/index.js`) prints the CLI usage instead of starting, and starting the e2e fixture fails on `preferences.density.apply is not self-contained`. Needs its own fix.
- Not done: the blog's comment form still posts through its API route; file uploads, async server validators and optimistic UI are out of scope.
