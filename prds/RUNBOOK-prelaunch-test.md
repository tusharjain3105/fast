# Runbook: test Fast v1.1.1 before it goes live

A hands-on pass over what a new user gets, run on your own machine before anything is pushed or
published. Parts 0 to 2, 4, 5 and 5b were run end to end on 2026-10-10 against the v1.1.1
release, and their expected output is what that run printed. The browser checklists in parts 3
and 6 describe intended behaviour; some are covered by `verify:scaffold` and the e2e suites, the
rest are first checked by you.

**Time:** about 75 minutes. Part 1 is automated; 2 to 6 are hands on.

**Pass means:** every box ticked, or every unticked box explained by a "Known, not a failure" item
at the end. Anything else is a no-go: note it in the results table and stop before part 8.

---

## Part 0: prepare (5 min)

```bash
cd ~/projects/personal/fast/fast
git status -sb                       # "## main...origin/main [ahead N]", nothing else listed
git tag | tail -1                    # v1.1.1
cat ~/.fast/releases/latest.json | head -2    # "version": "1.1.1"
lsof -i :3000                        # nothing: every server below uses port 3000
```

- [ ] Tree clean, on `main`, tag `v1.1.1` exists, `latest.json` says 1.1.1, port 3000 free.

If another Claude session is open on this checkout, close it first. One switched branches under
the last session and overwrote `package.json`.

## Part 1: the automated gate (15 min, unattended)

```bash
bun install
bun run test            # expect: 2071 pass, 15 skip, 0 fail
bun run check           # expect: exit 0. Lint warnings are known; errors are not
bun run test:e2e        # every Playwright suite: root, blog, riffline dev, riffline production
bun run verify:scaffold # expect last line: 184/184 checks passed
```

- [ ] `bun run test`: 0 fail. The 15 skips are the Redis half of the cache contract.
- [ ] `bun run check`: exit 0.
- [ ] `bun run test:e2e`: 0 failed in every suite.
- [ ] `verify:scaffold`: 184/184.

Use `bun run test`, not bare `bun test`: the bare form also collects the Playwright specs and
reports about 50 false failures.

## Part 2: install the scaffolder like a new user (5 min)

Outside the repo, so nothing resolves through the workspace. Run `create-fast`, the global
binary, never `bunx create-fast`: inside the Fast repo `bunx` picks the repo's own copy, which
writes `workspace:*` dependencies. It refuses anywhere in the repo except `apps/`, and an app in
`apps/` blocks the next release, so keep test apps in `~/fast-test` and upgrade them instead.

```bash
bun remove -g create-fast 2>/dev/null       # a stale global copy survives bun add -g
bun add -g file:$HOME/.fast/releases/1.1.1/create-fast-1.1.1.tgz
mkdir -p ~/fast-test && cd ~/fast-test
create-fast my-app                          # answer: Tailwind yes, SQLite yes, /admin yes, git no, install yes
```

- [ ] Prompts appear for name, styling, database, protected area, git and install.
- [ ] Ends with "Project created!" and next steps that say `bun run db:migrate`, `db:seed`, `dev`.
- [ ] `my-app/package.json` points `@fast/*` at `file:.../.fast/releases/1.1.1/...` tarballs.
- [ ] No "templates were last synced" warning.

```bash
cd my-app
bun run db:migrate      # ✓ Applied: 0001_init.sql
bun run db:seed         # ✓ Seeding complete
bunx tsc --noEmit -p .  # no output
bun run lint            # no errors
```

- [ ] All four succeed.

## Part 3: the app in development (20 min)

```bash
bun run dev             # http://localhost:3000, Studio at /__studio
```

Open http://localhost:3000 with the browser devtools console visible. Any red console error anywhere
in this part is a failure.

**Pages and binding**
- [ ] `/`: the counter increments and decrements.
- [ ] `/`: typing in the name input updates the greeting on every keystroke (that is `bind:value`).
- [ ] Nav shows `/`, `/about`, `/todos`, `/admin`, and each link navigates without a full reload
      (the devtools Network tab shows no new document request).
- [ ] View source on `/`: the HTML already contains the page content (server rendered).

**Database**
- [ ] `/todos` lists the two seeded todos.
- [ ] Add a todo; it appears. Refresh; it is still there.
- [ ] Toggle a todo; refresh; the toggle persisted.
- [ ] Submitting an empty todo is refused.

**Protected area**
- [ ] Visiting `/admin` logged out redirects to `/login`.
- [ ] "Log in as demo" lands on `/admin`.
- [ ] Logging out, then visiting `/admin`, redirects to `/login` again.

**Studio** at http://localhost:3000/__studio
- [ ] Routes lists every page, including `/admin` with its middleware.
- [ ] Logs shows the requests you just made, with timings.
- [ ] API Playground can call the todos server function and shows the result.
- [ ] Reactivity Graph shows nodes for the page you have open, and they flash as you type.
- [ ] Database panel shows the `todos` table and runs `select * from todos`.
- [ ] The floating dev launcher appears on app pages and opens Studio.

**Hot reload**, with `bun run dev` still running
- [ ] Type a name on `/`, then edit the heading text in `pages/page.tsx` and save. The heading
      changes without a page reload, and the typed name is still there.
- [ ] Edit `pages/_layout.tsx` and save. The page reloads. That is by design for layouts.
- [ ] Introduce a syntax error in `pages/page.tsx`. An error overlay appears; fixing it clears it.

## Part 4: the new `bind:` behaviour (10 min)

Still in `~/fast-test/my-app`, create `pages/bind-test/page.tsx`:

```tsx
import { state, store } from "@fast/core";

const name = state("Ada");
const draft = store({ handle: "", agree: false });

export default function BindTest() {
  return (
    <div>
      <input id="two-way" bind:value={name} />
      <input id="one-way" value={name.value} />
      <p id="name">Hello {name.value}</p>
      <input id="handle" bind:value={draft.handle} />
      <p id="handle-out">@{draft.handle}</p>
      <input id="agree" type="checkbox" bind:checked={draft.agree} />
      <p id="agree-out">{draft.agree ? "agreed" : "not yet"}</p>
    </div>
  );
}
```

Open http://localhost:3000/bind-test.

- [ ] Typing `Grace` in the first input shows "Hello Grace", and the second input follows it.
- [ ] Typing in the second input does **not** change the greeting. Plain `value=` is one way.
- [ ] Typing `ada` in the handle input shows "@ada". A store member binds two way.
- [ ] Ticking the checkbox shows "agreed".

Now create `pages/bind-bad/page.tsx`:

```tsx
import { compute, state } from "@fast/core";

const name = state("Ada");
const upper = compute(() => name.value.toUpperCase());

export default function BindBad() {
  return <input bind:value={upper} />;
}
```

- [ ] http://localhost:3000/bind-bad shows an error containing "bind:value needs something it can
      write to ... Got object (a read only Computed). For a one way read use value={...}."

Delete both test pages when done.

## Part 5: production build (10 min)

Stop `bun run dev`, then:

```bash
bun run build           # ends "🔒 Client bundle audit passed"
bun run start
```

- [ ] Build ends with the bundle audit passing.
- [ ] `/`, `/about`, `/todos` and the `/admin` login flow behave exactly as in part 3.
- [ ] Name binding on `/` and adding a todo work.
- [ ] `/__studio` returns 404 in production.
- [ ] No console errors.
- [ ] `bun run upgrade` prints "Already on Fast v1.1.1."

**The smallest app**, to check the scaffolder's other end:

```bash
cd ~/fast-test
create-fast tiny --no-tailwind --no-db --no-auth --no-git --install
cd tiny && bun run dev
```

- [ ] Home page renders unstyled, the counter and name binding work, and the nav has no
      `/todos` or `/admin`.

## Part 5b: upgrade an older app (10 min)

How an existing user moves to a new release, and how you keep a test app going from now on:
`bun run upgrade` after every release, never delete and re-create.

```bash
bun remove -g create-fast && bun add -g file:$HOME/.fast/releases/1.1.0/create-fast-1.1.0.tgz
cd ~/fast-test
create-fast old-app --no-tailwind --no-db --no-auth --no-git --install
cd old-app
bun run build           # prints the update notice
bun run upgrade
bunx fast --version     # 1.1.1
bun run dev
```

- [ ] The v1.1.0 scaffolder warns it is behind v1.1.1 and prints the command to update itself. It
      also says its templates were synced for v1.0.1: expected for that old release.
- [ ] `bun run build` prints "Fast v1.1.1 is available (you have v1.1.0)".
- [ ] `bun run upgrade` ends with "Now on Fast v1.1.1." and `package.json` points at the 1.1.1
      tarballs.
- [ ] The app serves at http://localhost:3000 after the upgrade.

Put the current scaffolder back:

```bash
bun remove -g create-fast && bun add -g file:$HOME/.fast/releases/1.1.1/create-fast-1.1.1.tgz
```

## Part 6: the apps in the repo (10 min)

Back in the Fast repo, one at a time, stopping each before the next:

```bash
bun run --cwd apps/website dev
```
- [ ] `/`, `/docs`, `/examples` (and each of the 8 examples), `/compare`, `/blog` render with no
      console errors. The todo example toggles with `bind:checked`.

```bash
bun run --cwd apps/riffline db:seed
bun run --cwd apps/riffline dev
```
- [ ] Sign in as `ada` / `riffline-demo-password`, post a riff, reply to one, quote one.
- [ ] Sign up a new account. The signup form's inputs bind and validate.
- [ ] Sign in as `juno` in a second browser: `ada`'s new riff arrives without a refresh.

```bash
bun run --cwd apps/blog dev
```
- [ ] Write a draft, publish it, comment on it, like it.

## Part 7: results

| Part | Result | Notes |
|---|---|---|
| 0 Prepare | | |
| 1 Automated gate | | |
| 2 Install and scaffold | | |
| 3 Development | | |
| 4 `bind:` | | |
| 5 Production | | |
| 5b Upgrade | | |
| 6 Repo apps | | |

## Part 8: go or no-go

"Live" means two different things, and only the first one is in reach today.

**Push to GitHub.** Safe when parts 0 to 6 pass, provided the repository is private: confirm on
GitHub before pushing, since it could not be checked from here.

```bash
cd ~/projects/personal/fast/fast
git push --follow-tags
```

`gh` here is logged in as `tushar-tequity`, which cannot see `tusharjain3105/fast`. Push over SSH
as `tusharjain3105`, or switch accounts with `gh auth switch` first.

**Publish to npm or announce.** Not yet, whatever this runbook says. [ROADMAP-launch.md](./ROADMAP-launch.md)
lists the blockers: `create-fast` on npm belongs to someone else, there is no LICENSE, no CI, the
name and scope are unsettled, and security by default is not built.

## Clean up

```bash
pkill -f "fast dev"; pkill -f "fast start"
rm -rf ~/fast-test
bun remove -g create-fast
```

## Known, not a failure

- **`/todos` server render shows a loading state, then fills in.** A component's `query()` resolves
  after hydration. Listed in the create-fast skill's known limits.
- **TypeScript accepts `bind:value={upper}`** in part 4. Only the runtime rejects it. Recorded as a
  PRD-59 follow-up.
- **`bun run check` prints lint warnings** (non-null assertions, a few `any`s). They predate v1.1.0.
- **15 skipped tests** in part 1: the Redis half of the cache contract. Run
  `docker run --rm -p 6379:6379 redis:7-alpine` first to include them.
