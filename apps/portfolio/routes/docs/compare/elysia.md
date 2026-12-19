---
title: "FAST compared with ElysiaJS"
---

# FAST compared with ElysiaJS

FAST is a full application stack. ElysiaJS is a TypeScript backend framework. Their useful overlap is at the server boundary: receiving a request, validating it, and returning a response.

| Area                 | FAST                                                               | ElysiaJS                                                         |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Main unit            | An application with routes, layouts, UI state and server functions | An API with routes, request/response schemas and lifecycle hooks |
| Types and validation | Runtime validators on server functions and typed application data  | Schema validation, inference and typed API tools                 |
| UI                   | FAST JSX, fine-grained state and static or server rendering        | Use your own UI stack or serve content from the API              |
| Data and workflow    | First-party typed SQLite, sessions and durable flows               | Choose the libraries and plugins that fit the API                |

Start with [FAST server functions](/docs/server/server-functions) or verify the backend API scope in [ElysiaJS's documentation](https://elysiajs.com/). This is a comparison of scope, not measured performance.
