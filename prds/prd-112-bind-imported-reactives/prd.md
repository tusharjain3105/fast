# PRD - PRD-112: bind: works on imported reactive values, and compile errors are never served

**Type:** bug fix
**Services:** `@fast/compiler`, `@fast/core`, `@fast/cli`
**Depends on:** nothing (builds on PRD-59 two way binding)
**Approved:** 2026-10-16 (user chose to fix it before prefetching; found by the user in `apps/sample`)

## Overview

`bind:value={globalStore.search}` fails when `globalStore` is a `store()` imported from another module
(`apps/sample/stores/global.store.ts`). The compiler decides how to bind from identifiers declared in the
same file (`classifyBindSource`, `packages/compiler/src/index.ts` ~305): an imported store, state or form
is unknown, so it throws `bind:value needs something it can write to`. A shared store in `stores/` is
the normal way to hold app state, and the docs promise `bind:` on a store member, so this breaks a
basic pattern.

It is made worse by the dev SSR plugin: on a compiler error it logs one red line in the terminal and
serves the file untransformed (`packages/cli/src/index.ts` ~354), and the second plugin (~393) swallows
the error with no message. The browser then shows a runtime error ("Got string") that hides the cause.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Imported sources | A member chain or identifier whose root is imported compiles to a runtime binding: if the target is already a writable box (a `state()`, a `form()` field) it is used as is, otherwise the member is wrapped in a get/set box | Follow imports and analyse the exporting module (slow, breaks on re-exports and barrels) |
| Locally declared sources | Unchanged: the compile time rules and errors stay | |
| Not writable at runtime (a plain const or a plain object's member, a Computed, `computed.value`) | The existing runtime error, naming the file and line the compiler recorded. A member is wrapped only when its root object is a `store()` proxy (core marks store proxies) | Wrap any member (silently writes into plain objects) |
| Reads of imported values in JSX (`{globalStore.search}`) | Reactive, like a local store read: an expression whose root is an imported binding is wrapped so its reads are tracked; a non-reactive import costs one compute that never re-runs | Document `compute()` for imported stores |
| Browser module with a compile error in dev | A module that throws the message, which the dev overlay shows (a browser cannot render an HTML page for an import); the page request itself gets the dev error page | |
| Compile errors in dev | Never served untransformed: the request answers with Fast's dev error page naming the file, line and message; the terminal says the same | Keep the untransformed fallback |
| Compile errors in `fast build` and `fast start` | The build fails with the message | |
| Off switch | None: a bug fix | |

## Functional requirements

**FR1** `bind:value` and `bind:checked` work on an imported `store()` member, an imported `state()`, and an
imported `form()` field, in SSR, hydration and client render, two way.
**FR2** Local sources compile exactly as before (golden output unchanged).
**FR3** A compiler error in dev shows the dev error page with file, line and message, in both server
plugins; no file is ever served untransformed or unstripped (`toClientSource` included). `fast build` exits non-zero with the message.
**FR4** JSX reads of an imported store member, `state()` or `compute()` update when the value changes,
in SSR output, hydration and client render, with no `compute()` written by hand.

## Testing

- Compiler unit tests: imported store member, imported state, imported form field, re-exported store;
  a local case stays byte-identical.
- Core unit test for the runtime bind helper (box passthrough, store member wrap, plain value error).
- e2e (root and production configs): `routes` page typing into an input bound to a store in a
  `stores/` module updates text elsewhere on the page and in a layout.
- CLI test: a file with a compile error gives the error page in dev and a failing `fast build`.
