# PRD - PRD-154: Fast Studio is where you build the app, not only where you inspect it

**Type:** feature (series owner: PRD-154 to PRD-158)
**Services:** `@fast/cli` (`fast studio` supervisor, Studio UI), `@fast/compiler` (code edits, dev tags), `@fast/core`, `create-fast`, docs
**Depends on:** PRD-81 to 83 (Studio 2 shell, traces, request details), PRD-85 (dev tags and the browser bridge, paused), PRD-126 (typed config), PRD-127, 128, 129, 130 (the production defaults onboarding writes)
**Approved:** 2026-11-07 (decisions below). The design canvas (task 1) is pending the user's approval before any build task.

## Overview

Studio 2 is an inspector beside the editor: requests, traces, speed, the database and an RPC
playground (`packages/cli/src/studio/`). It cannot create a route, change config or edit a file,
so building an app still means an editor, a terminal and the docs open side by side.
`bun create fast` asks a handful of one-off questions (db, SEO, deploy, UI) whose answers cannot
be revisited after creation.

The user asked for a development studio that is complete on its own, like a Jupyter server or
Shopify's admin: less code and boilerplate (not no-code), rich with AI, and able to connect the
user's own Claude Code. A new app starts in Studio with an onboarding that asks for everything a
production app needs, smartly, so one answer shapes the next, and ends with a configured app.

## Decisions

| Question | Decision | Alternatives considered |
|---|---|---|
| Source of truth | Code only. Every Studio action is a code edit (through the compiler's parser and MagicString), shown as a diff before it is written. Edits made in an editor or by Claude show up in Studio at once; there is no hidden project model (user, 2026-11-07: 1a) | A Studio project model that generates code; a hybrid with generated regions |
| How Studio runs | Its own process, `fast studio`, which supervises the dev server: it survives app crashes, restarts and installs, and runs before the app exists. Localhost only, opened with a token in the URL like Jupyter (user, 2026-11-07: 2a) | Inside `fast dev` at `/__studio`, as today |
| Entry point | `bun create fast` asks "Build in Studio or in the terminal?"; `--studio` skips the question. No separate package (user, 2026-11-07: 3a) | A `create-fast-with-studio` package |
| Editor | A full editor in Studio: CodeMirror 6, file tree, search, TypeScript errors and completions from a language-service worker (user, 2026-11-07: 4a) | Monaco; no editor, jump to the user's editor |
| AI | Three parts sharing one MCP server: an embedded terminal running the user's own `claude` CLI (their login, no keys in Studio); Fast's MCP server giving Claude the app's routes, schema, config, last errors and traces, and actions such as creating a route; context buttons ("fix this error", "explain this trace", "change this element") that send a prepared prompt (user, 2026-11-07: 5a) | MCP only; an agent inside Studio on an API key |
| Design before build | A design canvas for onboarding, the route builder and the workbench layout, approved by the user before any build task starts (user, 2026-11-07: 7a) | Spec only |
| Onboarding model | Surfaces (multi-select: public site, signed-in app, admin area, public API), then one of 14 categories, then capabilities pre-ticked by the category, then follow-ups only for what is ticked. From a reality check of 50 popular sites (`research-50-sites.md`): 44 of 50 combine surfaces, realtime is a capability not a type, marketplace is the largest group (user, 2026-11-07: A) | One of six application types (the first proposal) |
| Describe the app first | An optional first screen: a free-text description. Studio reads it, pre-fills surfaces, category, capabilities and starter entities, and asks a short questionnaire specific to the domain (for an auction marketplace: auction style, anti-sniping, authentication of items, fees, shipping and insurance, identity checks, disputes). Every pre-fill can be overridden; without a description the flow is unchanged (user, 2026-11-07) | Form only |
| What reads the description | The user's own Claude Code, run headless (`claude -p` with a fixed output schema), so Studio stores no keys. Without it, onboarding is manual (PM recommendation, accepted 2026-11-07) | An Anthropic API key in Studio; either |
| How far pre-fills go | Config, capabilities, starter data models and their routes (list, detail, create, domain actions such as bid), all in the one reviewed diff (PM recommendation, accepted 2026-11-07) | Config and capabilities only |
| Re-describing later | Project settings accepts an added description ("we now also do rentals") and proposes only the difference as a diff (PM recommendation, accepted 2026-11-07) | Used once at creation |
| Positioning | A framework with an AI-native Studio: Fast stays the product, Studio is its edge. Local, the user's own Claude, tested generators write the standard parts and AI handles the domain; every generated app passes `check`, `build` and `verify:scaffold`. Hosting is out of scope (user, 2026-11-07: A) | An AI app builder powered by Fast, likely hosted; Studio mostly without AI |
| Settings after creation | Onboarding answers become blocks in `fast.config.ts` (`app`, `seo`, `auth`, `deploy`, ...). "Project settings" is the same question flow, re-runnable: turning a capability on later writes the code it needs (PM, 2026-11-07) | A one-time wizard; a separate answers file |
| Undo | A git checkpoint before each Studio action; undo one or rewind to any checkpoint (PM, 2026-11-07) | Studio's own history |
| Ordering | PRD-130 first; the Studio PRDs and design run while PRD-88 and PRD-69 build (user, 2026-11-07: 8a) | Studio first |
| Off switch | Studio is dev-only and opt-in: nothing of it reaches a production build (PRD-92); an app created in the terminal never starts it; `fast dev` keeps working without it | None |

## The shape

```bash
bun create fast my-app          # "Build in Studio or in the terminal?" -> Studio
bun create fast my-app --studio # same, no question
cd my-app && fast studio        # later sessions: prints http://127.0.0.1:4700/?token=...
```

Studio's areas, all editing real files:

- **Onboarding and Project settings:** the question graph; answers write config blocks and code.
- **Routes:** a tree of `routes/`; Add page, API, layout or middleware as a form (path and params,
  render mode, auth guard, title and SEO, loader, input validation, flows); wizards such as "CRUD
  for an entity" (list, detail, form, API, validation).
- **Editor and preview:** CodeMirror beside a live preview with device frames; click any element
  to open its source line or send it to Claude (PRD-85 dev tags).
- **Claude:** the embedded terminal, the MCP server and context buttons.
- **Data, auth, forms, env, flows, deploy, tests:** each a form over the code it writes.
- **Inspect:** Studio 2's requests, traces, speed and database views move in unchanged.

## The series

| PRD | Outcome | Depends on |
|---|---|---|
| PRD-154 (this) | `fast studio` supervisor with token auth; onboarding question graph; answers written as config blocks and code; `bun create fast` Studio entry; Project settings re-runnable | Design canvas approved |
| PRD-155 | Routes builder, CodeMirror editor with TypeScript, live preview with click to source | PRD-154, PRD-85 dev tags |
| PRD-156 | Claude: embedded `claude` terminal, Fast MCP server, context buttons | PRD-154 |
| PRD-157 | Visual data, auth and forms tools | PRD-155 |
| PRD-158 | Deploy, tests and checkpoints with rewind | PRD-154 |

PRD-155 to 158 are written after this PRD's design is approved.

## Functional requirements

**FR1 Supervisor.** `fast studio` starts Studio on 127.0.0.1 with a random token, prints the URL,
starts and restarts the app's dev server, and stays up when the app crashes or before the app has
any routes. Requests without the token are refused; it never binds to another interface unless the
user passes a flag and is warned.

**FR2 Onboarding graph.** The questions, their dependencies and their defaults are data (one
module), so the flow and Project settings are the same code. An answer can hide, default or
require later questions. Every answer has a sensible default so "skip" always works.

**FR3 Answers become code.** Finishing onboarding writes `fast.config.ts` blocks and the files each
capability needs (auth pages and middleware, SEO, manifest, env, deploy files, starter entities and
routes), through the same generators `create-fast` uses, shown as one diff before it is written,
behind a git checkpoint. The app then runs with `fast dev` and passes `bun run check`.

**FR4 Re-runnable settings.** Changing an answer later (for example turning auth on) writes only the
difference, shown as a diff; a capability Studio cannot remove safely (because the app's own code
uses it) says so instead of deleting code.

**FR6 Describe first.** An optional description screen runs the user's `claude` CLI headless with a
fixed JSON schema (surfaces, category, capabilities, entities with fields and relations, routes,
domain questions with options). The result is validated against the schema; an invalid or missing
result falls back to the manual flow with a note. The domain questions and the pre-filled answers
feed the same graph as FR2, and the generated entities and routes appear in FR3's diff. Studio never
sends the description anywhere except the local `claude` process.

**FR5 Entry.** `bun create fast` asks "Build in Studio or in the terminal?" and `--studio` /
`--terminal` choose without asking. The terminal path is today's flow, unchanged.

## Testing

- Unit: the question graph (each dependency, defaults, skip), answer-to-config mapping.
- CLI: `fast studio` token refusal, binding, supervising a crashing dev server.
- Generators: every answer combination that `verify:scaffold` covers today, produced through the
  onboarding path, passes `bun run check`, `fast build` and the scaffold checks.
- e2e: onboarding end to end in a browser, then the app's home page.

## Migration

- `create-fast`: the Studio or terminal question; generators shared with onboarding.
- Docs: a Studio section (getting started, onboarding, settings, security model).
- `PRODUCT.md`: Studio as the development environment.

## Out of scope (this PRD)

- The editor, routes builder, preview, Claude bridge, visual tools, deploy and tests (PRD-155 to 158).
- Hosted or multi-user Studio; Studio in production.

## Review log

| Date | Comment | Decision | Where |
|---|---|---|---|
| 2026-11-07 | "Develop a futuristic and feature rich development studio... complete to do the development without existing editors... less code... rich with AI, connect my claude code" | Studio becomes a workbench that edits code; series PRD-154 to 158 | Overview, The series |
| 2026-11-07 | Brainstorm answers 1a 2a 3a 4a 5a, 6 yes with a reality check of 50 sites, 7a, 8a | Decisions table | Decisions |
| 2026-11-07 | Reality check of 50 popular sites | Onboarding model: surfaces, 14 categories, capabilities (user: A) | `research-50-sites.md`, Decisions |
| 2026-11-07 | "Suggest configuration based on application detailed description" (collectibles marketplace with bidding) | Describe-first screen, read by the user's Claude Code, pre-fills and a domain questionnaire, re-describable later | Decisions, FR6 |
| 2026-11-07 | "Looks like I'm transitioning into AI development zone as well eg. v0 or emergent" | Positioning A: framework with an AI-native Studio, local, generators first, no hosting | Decisions |
