# PRD-107 solution note: `cors()` for cross-origin requests

Merged into `feat/export-routes` as `0fc913f`. The commits are:
- `d116242`: the batteries bench apps, cherry-picked from `8396c9b`;
- `ac40588`: the PRD;
- `2797394`: review 1;
- `8e0434d`: review 2.

## What shipped

- **`cors(options)` and `compose(...middlewares)` from `@fast/core/server`.** `cors()` is folder
  scoped through `_middleware.ts` and opt-in.
- **Matching:**
  - the matched origin is echoed back, with `Vary: Origin` merged in, but not for `"*"`;
  - `credentials`, `methods`, `headers` (when unset, the request's are echoed), `exposeHeaders`
    and `maxAge` (default 600) are options.
- **Preflights:** an `OPTIONS` with `Access-Control-Request-Method` gets a 204 before the route
  runs, pre-built when the options are fixed.
- **Other requests:**
  - disallowed origins get no CORS headers;
  - `/__fast/rpc` is skipped;
  - a route's own CORS headers are kept or merged.
- **Refused at startup:**
  - `credentials` with `"*"`, and `"*"` inside a list;
  - a missing origin;
  - an http(s) string that is not its own origin (case, a trailing slash, a default port);
  - a RegExp that is not anchored at the end, or that has a top-level `|`;
  - a bad `maxAge`.
  - The `g` and `y` flags are stripped, and custom schemes (`chrome-extension:`, `capacitor:`)
    are taken as written.
- **`compose()`:** a synchronous throw becomes a rejection, a second `next()` is refused, and
  there are no unhandled rejections.
- **Elsewhere:**
  - the batteries benchmark apps use `cors()`;
  - the docs page is `docs/server/cors.mdx`;
  - a two-origin e2e test runs in dev and `fast start`.

## What running it found

- **Review 1:**
  - `g` and `y` flags made matches alternate between allowed and blocked;
  - an unanchored RegExp let other origins through;
  - `compose()` sync throws skipped outer `.catch`;
  - route-set `Expose-Headers` were overwritten;
  - misspelled origins silently matched nothing.
- **Review 2:**
  - alternation got past the `$` check;
  - custom app schemes were refused;
  - an escaped `\$` counted as an anchor.
- **Speed:** with the batteries app on a loaded machine, `cors()` matches the hand-written
  headers within noise. In process, it costs about 0.25 µs per request.

## Verification on the merged tree

- `bun run check` passes, and the unit suite has 2905 passing tests with 0 failures on two
  reruns. The first run had one flaky failure.
- e2e: root 128 (1 skipped), blog starter 21, production 32, start 20, website 25.
