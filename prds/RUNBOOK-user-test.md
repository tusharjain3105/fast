# Runbook: try Fast as a new user (v0.2.2)

You are someone who heard about Fast and wants to build an app with it. You have never seen its
source. Use only what a user would have: the terminal output, your app's README, the docs site and
Studio. Do not open the Fast repository to work out how something works. If you get stuck, that
is a finding, not a reason to look.

**Time:** about 90 minutes. **Browser:** Chrome or Firefox, devtools console open throughout.

**What you are testing:** whether a new user gets from nothing to a working, shipped app without
help. Every place you hesitate, guess, hit an error or have to read twice goes in the findings
log at the end, even if you worked it out.

---

## Tester setup (not part of the user journey)

Fast is not on npm yet, and the docs site is not hosted. These two steps stand in for
`bun create fast` and for visiting the docs website, which is what a real user would do.

```bash
bun add -g file:$HOME/.fast/releases/0.2.2/create-fast-0.2.2.tgz   # stands in for npm
PORT=4000 bun run --cwd ~/projects/personal/fast/fast-main/apps/website dev
```

The docs are now at http://localhost:4000/docs. Leave that running in its own terminal. Work in a
fresh folder outside the Fast repo:

```bash
mkdir -p ~/fast-test && cd ~/fast-test
```

---

## 1. Create your first app (10 min)

Start at http://localhost:4000/docs and follow **Getting started** as a newcomer would.

```bash
create-fast my-app
```

Choose **Blank app**, then Tailwind, SQLite and the protected /admin area. Let it install.

- [x] Every question is clear without reading the docs first.
- [x] It ends with "Project created!" and tells you exactly what to run next.
- [x] Running those next steps, in order, works first time.
- [x] The README in `my-app/` explains what you got and how to run it.
- [x] The docs' getting-started steps match what you actually saw.

## 2. Look around (10 min)

```bash
bun run dev
```

- [x] http://localhost:3000 loads with no console errors.
- [x] The counter works. Typing your name updates the greeting as you type.
- [x] The nav reaches every page without a full page reload.
- [x] `/todos` shows two example todos. You can add one, tick one, and both survive a refresh.
- [x] `/admin` sends you to a login page. Logging in gets you in; logging out locks you out again.
- [x] You can find Studio from the app itself (the floating launcher), without being told the URL.
- [x] In Studio you can see your routes, the requests you just made, and your `todos` table.

## 3. Make it yours (30 min)

Do each task using only the docs and Studio. The pass condition is what you should see; how you
get there is up to you. Note how long each takes and where the docs fell short.

**3a. Change something and watch it update.** Type your name on the home page, then change the
page heading in your editor and save.
- [x] The heading updates without a reload, and your typed name is still there. > @claude State doesn't survive navigation
- [x] Breaking the file (a syntax error) shows a readable error in the browser; fixing it clears
      the error.

**3b. Add a page.** Create a `/contact` page with a name field and a message that says
"Thanks, <name>" live as you type. Add it to the nav.
- [x] It works, and you found how to do the live binding in the docs.

**3c. Add derived state.** On `/todos`, show "N left" that updates the moment you tick or add a
todo.
- [x] It updates without a refresh, and you didn't need to manage the update yourself.

**3d. Store something new.** Give each todo a due date (or any new field) that you can set when
adding it, and that survives a restart of `bun run dev`. > @claude docs seems outdated
- [ ] You found how to change the database and run the change from the docs.
- [ ] Studio's Database panel shows the new column.

**3e. Protect a page.** Make `/contact` require login, the same way `/admin` does.
- [x] Logged out, `/contact` sends you to the login page.

## 4. Start from a template instead (15 min)

Stop the app, then:

```bash
cd ~/fast-test
create-fast my-blog
```

This time choose **Start from a template**, then **Blog**.

- [x] It's clear what the template includes before you pick it.
- [x] The next steps it prints work, and the README tells you how to sign in.
- [x] You can sign in, write a draft, publish it, comment on it and like it. > @claude If I like and go back to previous page, the likes doesn't reflect without reload
- [x] Signed out, you can't see anyone's drafts.
- [x] The README helps you find where each feature lives in the code.

## 5. Ship it (10 min)

In `my-blog`, do what the README says to run it in production.

- [ ] It's clear from the README or the error that production needs a `SESSION_SECRET`, and how
      to make one. > @claude didn't understand what you're talking about. Is it documented anywhere? Tried to build and start then it asked for this key. I have generated and added to .env but it wasn't read. I had to pass inline eg KEY=value bun start.
- [ ] With the secret set, the production app works the same as in development: sign in, post,
      comment.
- [ ] Studio is not reachable in production.
- [ ] Repeat for `my-app`: it builds, starts, and behaves the same as in development, including
      everything you added in part 3.

## 6. Get an update (10 min)

A user who created an app on an older release finds out about and installs a newer one.

Tester setup, to stand in for "this app was created a while ago":

```bash
bun remove -g create-fast && bun add -g file:$HOME/.fast/releases/0.2.0/create-fast-0.2.0.tgz
cd ~/fast-test && create-fast old-app --no-tailwind --no-db --no-auth --no-git --install
```

As the user:

```bash
cd old-app && bun run dev
```

- [ ] Fast tells you a newer version exists, and what to run to get it.
- [ ] Running that upgrades the app, and it still works afterwards.
- [ ] Nothing in your code had to change.

Put the current scaffolder back:

```bash
bun remove -g create-fast && bun add -g file:$HOME/.fast/releases/0.2.2/create-fast-0.2.2.tgz
```

## 7. Findings log

One row per moment of friction. Severity: **blocker** (could not continue), **major** (continued
only by guessing or reading source), **minor** (slowed down, confusing wording), **nice** (an
idea).

| # | Part | What I tried | What I expected | What happened | Severity |
|---|---|---|---|---|---|
| 1 | | | | | |

**Overall:** would a new user get from nothing to a shipped app alone? Yes, no, or with help at
which step.

## Known, already logged

Do not log these again.

- `/todos` shows a loading state for a moment before the todos appear.
- The blog template lists `elysia` as a dev dependency; it only exists so type checking passes.
- TypeScript does not flag `bind:value` on a read-only value; the browser error does.
- Safari may drop the production login cookie on http://localhost (it is `Secure`). Use Chrome or
  Firefox.

## Clean up

```bash
pkill -f "fast dev"; pkill -f "fast start"
rm -rf ~/fast-test
```
