# PRD-68 solution note (in progress)

Task 1 ("Fast wins every scenario") is not done yet. This note records what has merged so far.

## Merged into `feat/export-routes`

- **Stream B** (`c8afbf4`): an SSR compile target that folds static JSX into string literals, with
  output identical byte for byte (a golden test over every page of the fixture, blog, website
  and bench apps, with exact page lists), single-pass escaping, and one request scope per render.
  The off switch is `ssr: { templates: false }`, recorded at `fast build`, with
  `FAST_SSR_TEMPLATES` as an override.
- **Stream A** (`a7bc5e6`): `fast start` plans routes at startup and serves every route through
  Bun.serve `routes`, with middleware composed in. Handlers that return synchronously are called
  synchronously, and the context is built lazily. There are no dev wrappers in production, and
  pre-rendered pages are served from memory. The parity check sent about 1,700 requests to the
  old and new servers on three apps, and the responses were identical.

## Numbers so far (oha, 100 connections)

| route | before | after A + B | Elysia 1.4.30 | ratio |
|---|---|---|---|---|
| plaintext | 41,730 | 107,802 | 108,894 | 0.99 |
| json | 42,130 | 101,866 | 106,623 | 0.96 (full run before the review fixes: 0.98) |
| post-json | 38,965 | 76,336 | 74,120 | 1.03 |
| ssr | 7,843 | 26,783 | 37,824 | 0.71 |
| pre-rendered static page | 18,550 | 89,014 | 91,700 | 0.97 |

These are quick runs from the stream A session. FR5 claims need the full protocol.

## Round 2 (in progress)

- **ssr:** a profile of the combined build, then removing what dominates.
- **Static pages:** served from a small function route with pre-built bytes.
- **json:** confirm with a full run.
- **Security:** the Host header is in fill URLs.

## Measurements and method

- `ablation-results.md`: the stage 2 ablation of 14 proven and 7 disproven causes.
- `native-results.jsonl`: raw Bun ceilings, workers, static Responses, Elysia clustered.
