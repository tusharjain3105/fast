# PRD-150 task 5: blog login as a flow, e2e U1 to U18, docs

Worktree `/Users/tequity/projects/personal/fast/fast-feat150`, branch `feat/prd-150`. Read `prd.md` (Testing, Migration, Review log), `review-decisions.md`, `prds/prd-149-flows/02-developer-experience.md` (the page), `03-user-experience.md` (U1 to U18), and option A's login in the API options page (copied below in short). Tasks 1 to 4 are done.

## The blog starter (`apps/starters/blog`)

Replace the fetch-based `/login` page and `routes/api/auth/login`, `signup` with flows. Keep `logout` and `me`.

- `flows/login.flow.ts`, `per: "visitor"`, `from: "page"`, `idle: "30m"`, `initial: "identify"`, `urls: false`:
  - `identify` (email): unknown email goes to `create` (choose a password, then signed in, i.e. signup lives in the flow); known goes to `password`, or to `otp` if the account prefers codes.
  - `password`: 5 wrong tries go to `locked` (15 m, `after`), `useOtp` and `back` events. A right password on a new device goes to `otp`.
  - `otp`: 6-digit code emailed through an effect, `resend` with `cooldown: "30s"`, expires after 10 m back to `identify`; the email also carries a `link()` with `otherDevice: "code"` (server-only event, per decision 17a).
  - `locked`: lock-notice email, `after: { "15m": "identify" }`.
  - `done`: `final`, `redirect: "/"`, signs in with the starter's session, records the device, sends a new-device email (with an `approve` link whose `{ approved }` false locks the account and signs out sessions, per 14b), and starts onboarding.
  - Every state has a `title`; `view()` exposes `identifier` (masked email) only.
- `flows/onboarding.flow.ts` with `flow.steps`, `per: "user"`, `until: "finished"`: welcome now, nudge after 1 h, follow-up after 3 d. Publishing a first article sends `finished`.
- Known devices: a small table (migration with down file) keyed by user and a device id cookie.
- Mail: the starter has no mail provider and you must not add a paid one. Add `lib/mail.ts` with one `send({ to, subject, text })` and a transport chosen by env. Default transport in dev and tests writes each message to the console and to an outbox the e2e can read (e.g. `.fast/outbox/*.json` or a dev-only `/dev/outbox` route that is absent in production builds). In production with no transport configured: password sign-in works, the OTP path is not offered, and `fast start` logs one clear line. Document how to plug a real provider.
- The page uses `login.use()`, a `Switch` over `run.state` (not `screen`), `run.event()` forms that work without JavaScript, `run.pending`/`isPending`, `run.slow`, `run.error` + `retry()`, `run.notice`, `run.cooldown("resend")`.
- Keep the visual style of the existing starter UI (`routes/_ui`).
- The create-fast template that copies the blog must still scaffold and pass `verify:scaffold`.

## e2e

- Starter e2e (`apps/starters/blog/e2e`): sign up, sign in with password, wrong password lockout, OTP via the outbox, resend cooldown, new-device OTP, refresh on the OTP step (U1), JavaScript off (U5), sign out. Update existing specs that used the old API routes.
- Framework e2e: map U1 to U18 in `03-user-experience.md` to specs in `tests/e2e` (fixture app) and `tests/e2e-prod`. Many exist from tasks 1 to 4; add only the missing ones, and list the mapping (U number to spec and test name) in your report. Anything that genuinely cannot be tested (e.g. U10 server restart if impractical), say why.

## Docs

- `docs/server/flows.mdx`: the page part is mostly written; add a full worked example matching the starter's login, and check every API named in the doc exists.
- `docs/rendering/isr-ppr-static.mdx`: a flows note (use() makes a page BYPASS; PPR with `<Dynamic>`; prebuilt export fails with FLOW_PREBUILT).

## Done

- `bun run check` (git add new files first), `bun run test` (only the 2 known bench failures), full `CI=1 bun run test:e2e` once at the end with no edits during it, `bun run verify:scaffold`.
- One commit `feat: blog starter login as a flow, flow e2e U1 to U18, docs (PRD-150 task 5)` with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `--no-verify` only if the 2 bench tests are the sole hook failures.
- Do not edit `prds/`. Do not push. `HUSKY=0 bun install` if needed; pkill only this worktree path.
- Do not stop for product questions: take the safest reasonable option and list each in your report.
- Report: what you built, decisions with reasons, the U1 to U18 mapping, test counts, anything left out.
