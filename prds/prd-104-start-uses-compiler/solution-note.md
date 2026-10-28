# PRD-104 solution note

Done: merged as `39550c7` (commits `c963837`, `dae351f`).

## What shipped

- `fast start` registers the Fast compiler plugin (devtools off, no HMR) before it imports the build
  manifest, whenever it is not running from the server bundle. `fast build` registers it before the
  static pre-render imports routes.
- e2e-prod checks compiler output on SSR, static and ISR pages (compute markers, a hidden `<Show>`
  branch that never runs) and the PPR shell.

## What running it found

- Before the fix, production differed from dev: `/binding` and `/error-boundary` returned 500,
  reactive text had no compute markers (so hydration ids could not line up), hidden `<Show>`
  branches were built, and a PPR hole ran in the shell. Static pages built by `fast build` had the
  same problem.
- After the fix the server HTML of 17 fixture pages is byte-identical between `fast dev` and
  `fast start`, apart from dev scripts and inline vs linked CSS.
- Startup cost: about 15 to 20 ms more on the fixture app (the compiler runs once per module); no
  per-request cost.
- The built server bundle `.fast/dist/server/index.js` crashes on boot (ENOENT
  `.fast/dist/package.json`); `fast start` does not use it (PRD-92).
- PRD-79's server numbers were measured before this fix and must be rerun.
