# Roadmap: secure by default

Status: **draft, for review.** Nothing here is committed to beyond PRD-48, which
is specified separately in [prd-48-middleware](./prd-48-middleware/prd.md).

Fast should be secure because you used it, not because you read a checklist. A
new app should ship a strict Content-Security-Policy, the recommended header
set, CSRF protection and hardened cookies without the developer configuring
anything, and should refuse to build a production bundle that has quietly lost
one of them.

This plan is three PRDs. It exists because "add some security headers" is a
Tuesday afternoon, and "the framework is secure by default" is not.

## The thesis, in one paragraph

Every other framework ships CSP as a configuration option, because a framework
that does not render your HTML cannot know which inline scripts are legitimate.
Fast renders the HTML. It emits the state script, the module boot script, the
importmap and the style block itself, and it knows which render mode produced
the page. That is exactly the information a correct CSP needs, and it is the
reason Fast can turn strict CSP on by default and have it work. This is not a
header list. It is the one security feature the architecture makes genuinely
easier, and it should be the headline.

## What is true today

Established by reading the code, not by memory.

| Claim | Evidence |
|---|---|
| There are no security headers anywhere | No CSP, HSTS, `nosniff`, `Referrer-Policy` or `Permissions-Policy` in `packages/`, or in `docs/` |
| Fast emits its own inline scripts and styles | `packages/core/src/ssr/render.ts:164`, `packages/cli/src/index.ts:2025`, `:2071`, `:2113`, `:2116` |
| Route handlers leak internal error messages | `packages/core/src/adapters/handler.ts:23` and `packages/cli/src/index.ts:1222` return `{ error: message }` to the client |
| The general cookie API is not hardened | `packages/core/src/server/cookie.ts:22` defaults to `sameSite: "lax"` only — no `HttpOnly`, no `Secure` |
| Session cookies *are* hardened | `packages/session/src/cookie-attributes.ts:20` forces `HttpOnly`; `create-session.ts:30` auto-enables `Secure` in production |
| There is a config file to hang this on | `fast.config.ts`, loaded for its `studio` field at `packages/cli/src/index.ts:781`. No app uses it yet |

The fourth and fifth rows together are the shape of the problem: the framework
did the hard thing correctly in the one place someone thought about it, and
nowhere else. That is what "by default" is supposed to fix.

### A note on honesty

`docs/README.md` lists the things Fast does not do. "No security headers" is
not one of them, and neither is CSRF. By the gap-closure roadmap's own rule —
the published list is the promise — an unlisted gap is worse than a listed one.
**The first commit of this phase should add these to the gap list**, before any
of them is closed, so the list is true on the way in as well as on the way out.

## Decisions taken

Four, with the reasoning, so a later reader can tell which were judgement calls.

### 1. Scope is all four pillars

Headers and CSP, the request boundary (CSRF, cookies, error discipline), and a
production preflight. Partial coverage invites the worst outcome: a framework
that claims security-first and has one hardened surface, so nobody checks the
others.

### 2. The same strict policy in development and production

Not "permissive in dev, strict in prod". That combination produces the single
worst failure mode available — works on your machine, 500s on deploy — and a
framework making this claim cannot ship it. Development adds exactly the origins
Fast's own tooling needs (Studio, the HMR socket) and nothing else.

The cost is real and should be stated: the first time someone adds a third-party
script they will hit a CSP violation. That is the feature working. The
alternative is they hit it in production.

### 3. Relaxations are additive; switching off is explicit

A `security` field in `fast.config.ts` where a directive extends the secure
baseline rather than replacing it:

```ts
export default {
  security: {
    scriptSrc: ["https://cdn.example.com"],   // added to the default
  },
};
```

Fast's "nothing forced" rule (PRD-70 principle 8) still applies: every default
here (the headers, the CSP, the body-size cap, hidden production errors) has an
off switch or a relaxation in the same `security` field. What there is no way
to do is replace the policy by accident. Switching a protection off is its own
named setting, never a side effect of supplying a policy. The failure this
prevents is specific and predictable: someone needs one CDN, pastes a policy
from a blog post, and silently loses every other protection. Because
relaxations and off switches are declared in one greppable place, the
preflight in PRD-60 can read them and refuse or warn on the dangerous ones.

### 4. Delivered as middleware, on top of PRD-48

The default headers are a framework-supplied middleware at the root of the
PRD-48 chain, not a special case in the dispatcher. One composition story, and
it means the framework's own security layer is built out of the same mechanism
applications use — which is the honest test of whether that mechanism is good
enough.

## The hard part: nonces cannot survive a static render

A per-request nonce is the standard way to do strict CSP. It is also wrong for
half of Fast's rendering modes, and getting this wrong would ship something that
looks like protection and is not.

A `static` page's HTML is generated once and served to everyone. A nonce baked
into that HTML is a constant. Any attacker can read it off the page and use it,
so the policy would be decorative.

The policy therefore follows the render mode:

| Render mode | CSP source expression | Why |
|---|---|---|
| `ssr`, `client` | `'nonce-<per-request>'` | HTML is generated per request, so the nonce is unguessable |
| `static`, `isr`, `ppr` | `'sha256-<digest>'` | HTML is generated once; a hash over the exact inline content is stable and just as strict |

Fast can make this decision because it has the render mode and the inline
content at the same moment. A middleware bolted on after rendering has the
bytes but not the mode; a build plugin has the mode but not the per-request
bytes. This is the part of the feature that is architecture rather than
configuration.

**Two consequences that are easy to miss.**

The inline content must become byte-stable for hashing to work at all. Today
`JSON.stringify(stateData)` at `packages/core/src/ssr/render.ts:164` has no
ordering guarantee across renders. If the bytes move, the hash is wrong and the
page breaks — intermittently, which is the worst way for it to break. Making the
state serialisation deterministic is a prerequisite, not a nice-to-have.

Studio injects the mini studio into development pages (PRD-85; it replaced the
launcher pill): one inline module script carrying the page's nonce, which imports
the overlay and the dev bridge, with `'strict-dynamic'` admitting what it loads.
Under a strict CSP the dev tools keep working through that nonce. A built app
injects nothing.

## PRD-77: Headers and CSP

Promoted to [prd-77-headers-and-csp](./prd-77-headers-and-csp/prd.md) on 2026-10-18; that file is now the spec.

**Depends on:** PRD-48.
**Size:** Large.

Owns security headers and CSP. PRD-70 and PRD-72 defer to it rather than
shipping their own `securityHeaders()`. Each header and the CSP can be relaxed
or switched off in `fast.config.ts`.

Nonce and hash generation, threaded through SSR into every inline script and
style Fast emits; the render-mode split above; the full header set; the additive
`security` config.

The header set, with the default value and the reason it is defaulted that way:

| Header | Default | Note |
|---|---|---|
| `Content-Security-Policy` | Strict, with `'strict-dynamic'` on `script-src` | The subject of most of this PRD |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Production only. Sending it over plain HTTP in dev locks developers out of `localhost` |
| `X-Content-Type-Options` | `nosniff` | No reason to ever omit |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | The modern default; leaks no path |
| `Permissions-Policy` | Deny camera, microphone, geolocation, payment | Additive opt-in for apps that need them |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates the browsing context |
| `Cross-Origin-Resource-Policy` | `same-origin` | |
| `frame-ancestors` | `'none'`, via CSP | `X-Frame-Options` is superseded; CSP is the one that is honoured |

`Cross-Origin-Embedder-Policy` is deliberately **not** defaulted on. It breaks
every third-party embed and is only needed for `SharedArrayBuffer`, which
nothing in Fast requires. Defaulting it on would teach people to disable the
security config wholesale, which costs more than it buys.

**Acceptance sketch.**

- A new app created by `create-fast`, with no security configuration, serves a
  strict CSP and every header above, and its pages work.
- The same app in `static` mode serves hash-based CSP, and the hashes match the
  bytes actually served. Verified by fetching the page and recomputing.
- A page rendered twice in `static` mode produces byte-identical inline content.
- Adding one origin to `scriptSrc` in config adds it and changes nothing else,
  verified by diffing the full policy.
- Studio and HMR work in development under the enforced policy.
- A CSP violation in development is reported visibly rather than silently.

**Risk.** A broken CSP breaks the whole page, and the hash path breaks
intermittently if determinism regresses. This wants a browser sweep across all
five render modes before merge, not a happy-dom suite.

## PRD-78: The request boundary

Promoted to [prd-78-request-boundary](./prd-78-request-boundary/prd.md) on 2026-10-18; that file is now the spec.

**Depends on:** PRD-48. **Must land before PRD-49.**
**Size:** Medium.

Owns the body-size cap and hiding production error messages. PRD-70's body
parsing (FR2) and error rendering (FR4) apply them rather than defining their
own; PRD-70 keeps `HttpError`, `error()` and `onError`. Both have an off switch
or relaxation in `fast.config.ts`.

Four things that share one theme: what the boundary accepts, and what it refuses
to say.

**CSRF for non-JSON POSTs.** RPC is currently defended by insisting on
`application/json`, which a cross-origin form cannot send without a preflight.
PRD-49's progressive-enhancement forms post form-encoded by design, which
removes that defence exactly when JavaScript is unavailable and the fallback
matters most. So form-encoded and `text/plain` POSTs need a real token: issued
with the form, verified on submission, bound to the session.

This is the ordering change to the gap-closure roadmap. PRD-49 as currently
sequenced would reopen a hole PRD-47 deliberately closed.

**Cookie defaults.** `HttpOnly` on by default, `Secure` on by default in
production, `SameSite=Lax` as today — bringing the general cookie API up to what
`packages/session` already does. A cookie that genuinely must be readable from
JavaScript says so explicitly.

**Error-response discipline.** Extend PRD-47's rule — the message, and only when
it is an `Error`; no stack, no file path, no cause chain — to
`packages/core/src/adapters/handler.ts:23` and `packages/cli/src/index.ts:1222`.
In development the full error still reaches the overlay; in production the
client gets a generic 500 and the server log gets everything.

**Body-size limit.** A default cap on request bodies, configurable or switched
off in `fast.config.ts`, applied to route handlers and the RPC endpoint. A body
over it is a 413.

**Acceptance sketch.**

- A cross-origin form POST to a route handler is rejected without a valid token,
  and the same POST from the app's own form succeeds.
- A token is bound to the session: a token issued for one session fails in
  another.
- `cookies.set("x", "y")` produces `HttpOnly` and, in production, `Secure`.
- A route handler throwing in production returns no internal message; the same
  throw in development reaches the overlay in full.
- A body over the limit is refused before it is buffered.

## PRD-60: Production preflight

**Depends on:** PRD-77, PRD-78. Merges with PRD-56's stale-build check;
[ROADMAP-launch.md](./ROADMAP-launch.md) merges PRD-60 with PRD-56 in Phase 3.
**Size:** Small to medium.

`fast build` and `fast start` inspect the app and refuse, or warn, before
anything is served. Because relaxations are declared in config, there is
something concrete to inspect.

Checks: a `security` config containing `'unsafe-inline'`, `'unsafe-eval'` or a
bare `*`; HSTS disabled in a production build; a session secret left at a
development default or absent; cookies configured `SameSite=None` without
`Secure`; the PRD-56 check that the build is current.

**The refuse-or-warn line matters** and should be decided in the PRD, not here.
The starting position: anything that makes the app insecure *right now* refuses;
anything that is merely suspicious warns. A framework that warns about
everything trains people to ignore it.

**Acceptance sketch.** A deliberately weakened configuration fails the build
with a message naming the setting and the file. A clean app passes silently. The
check runs in CI as well as locally.

## Changes to the gap-closure roadmap

1. **New dependency:** PRD-78 before PRD-49.
2. **New dependents on PRD-48:** PRDs 77 and 78, which makes 48 load-bearing for
   more than it was.
3. **PRD-60 overlaps PRD-56**, which already owns "`fast start` does not check
   that the build is current". They should be one implementation.
4. **Two new gap-list entries** to add before any of this is built: no security
   headers, and no CSRF protection.

Revised Phase 1:

```
PRD-47 server functions                              done
   └── PRD-48 middleware
          ├── PRD-77 headers and CSP
          └── PRD-78 the request boundary
                 └── PRD-49 form progressive enhancement
PRD-60 production preflight   (after 77 and 78; merge with 56)
```

## Deliberately out of scope

- **Rate limiting as a default.** Real rate limiting needs shared state across
  processes, which means a storage decision the framework should not make for
  you. It ships as `rateLimit()`, an opt-in middleware with a memory or Redis
  store, in PRD-72 (see PRD-70's roadmap).
- **Authentication and authorisation policy.** `@fast/auth` and PRD-48 middleware
  cover this. This phase is about the defaults underneath it.
- **Dependency and secret scanning.** A CI concern, not a framework one.
- **Subresource Integrity for third-party scripts.** Worth doing, but it needs
  the build to know about external origins, and that is a PRD-77 follow-up
  rather than part of it.

## Open questions for review

1. **Is PRD-60 its own PRD, or the security half of PRD-56?** Merging is tidier;
   splitting means the security work is not blocked behind PRD-56, which the
   gap-closure roadmap puts near the end.
   *Answered in [ROADMAP-launch.md](./ROADMAP-launch.md): merge, as PRD-56 + PRD-60 in Phase 3.*
2. **How far does `create-fast` go?** A scaffolded app could include a commented
   `security` block showing how to extend the policy, or include nothing on the
   grounds that nothing needs configuring. The second is more in keeping with
   "secure because you used it".
   *Answered in [PRD-77](./prd-77-headers-and-csp/prd.md) (PM, 2026-10-18): the scaffold writes a commented `security` example.*
3. **Should a CSP violation in development be fatal?** Reporting it visibly is
   agreed. Halting the render on one would catch mistakes immediately and would
   also be intensely annoying.
4. **Do the apps in `apps/` migrate as part of this, or after?** `website` and
   the blog starter (`apps/starters/blog`) are the only real evidence that the
   defaults do not break working applications, which argues for during.
   (`blog` and `riffline` were removed on 2026-10-10.)
   *Answered in [ROADMAP-launch.md](./ROADMAP-launch.md): during the work.*
