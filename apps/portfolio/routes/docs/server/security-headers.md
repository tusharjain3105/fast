---
title: "Security headers and CSP"
---

# Security headers and CSP

A new Fast app sends a strict Content-Security-Policy and the recommended security
headers with no setup. Fast renders the HTML and writes every inline script and style
it needs, so it can seal each one with a nonce or a hash and leave `'unsafe-inline'`
out of the policy. You add origins in `fast.config.ts`; you never write the policy.

## API

```ts
// fast.config.ts: every field optional, each with a typed default
import { defineConfig } from "@fast/core/config";

export default defineConfig({
  security: {
    csp: {
      scriptSrc: ["https://cdn.example.com"], // adds to the default; 'unsafe-inline' is a type error
      connectSrc: ["wss://realtime.example.com"],
      reportOnly: false, // true: report violations, block nothing
      styleAttributes: true, // false: style="..." attributes need the policy too
      reportTo: "/csp-report", // optional endpoint
    }, // csp: false turns the CSP off
    headers: {
      hsts: { maxAge: 31536000, includeSubDomains: true, preload: false }, // fast start only
      referrerPolicy: "strict-origin-when-cross-origin",
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
      crossOriginOpenerPolicy: "same-origin",
      crossOriginResourcePolicy: "same-origin",
      contentTypeOptions: true, // each header also accepts false
    }, // headers: false turns the non-CSP headers off
    bodyLimit: 1_048_576, // bytes; a larger request body is a 413. false: no cap
    hideErrors: true, // fast start: unexpected errors answer generically, with a request id
    csrf: true, // a POST, or a PUT, PATCH or DELETE with a form, text/plain or untyped body, needs the token
  },
});
```

Every key, its type and its default is in the generated table of
[fast.config.ts](/docs/tooling/config#api), under `security`. `fast config` prints the
resolved keys and the exact headers `fast start` sends.

The headers, with no configuration:

| Header                         | Default                                                | Sent on                           |
| ------------------------------ | ------------------------------------------------------ | --------------------------------- |
| `Content-Security-Policy`      | The policy below                                       | HTML responses                    |
| `Strict-Transport-Security`    | `max-age=31536000; includeSubDomains`                  | Every response, `fast start` only |
| `X-Content-Type-Options`       | `nosniff`                                              | Every response                    |
| `Referrer-Policy`              | `strict-origin-when-cross-origin`                      | Every response                    |
| `Permissions-Policy`           | `camera=(), microphone=(), geolocation=(), payment=()` | Every response                    |
| `Cross-Origin-Opener-Policy`   | `same-origin`                                          | Every response                    |
| `Cross-Origin-Resource-Policy` | `same-origin`                                          | Every response                    |

The policy, as `fast config` prints it (the placeholder is the response's nonce or hashes):

```
default-src 'self';
script-src <nonce or hashes> 'strict-dynamic' 'self' https:;
style-src 'self' <nonce or hashes>;
style-src-attr 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self';
connect-src 'self';
worker-src 'self';
base-uri 'self';
form-action 'self';
frame-ancestors 'none';
object-src 'none'
```

`'self'` and `https:` in `script-src` are there for old browsers only: a browser that
understands `'strict-dynamic'` ignores them and trusts a script by its nonce or hash, and
whatever that script loads. `Cross-Origin-Embedder-Policy` is not sent: it breaks
third-party embeds and only `SharedArrayBuffer` needs it.

Nonce or hash, by render mode:

| Mode            | Fast's inline scripts and styles                                       | Why                                                                                             |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `ssr`, `client` | `'nonce-<random>'`, new for every response                             | The HTML is made per request, so a fresh nonce costs nothing                                    |
| `static`, `isr` | `'sha256-<digest>'` of each block                                      | The HTML is made once and served to everyone; a nonce in it would be a constant anyone can read |
| `ppr`           | Hashes for the cached shell; the per-request holes script gets a nonce | The shell is made once, the holes on each request                                               |

Refused when `fast dev`, `fast build` or `fast start` loads the config, naming the key path
(and a type error first):

- `'unsafe-inline'`, `'unsafe-eval'` or `'unsafe-hashes'` in any source list, and a bare `*`
- a scheme other than `https:` in `scriptSrc` or `workerSrc` (`data:` and `blob:` would run
  any code they are given)
- a keyword without its quotes (`self` for `'self'`), or a string that is not a source
- `reportTo` that is not a path on this origin or an https URL
- `hsts.preload: true` without `includeSubDomains` and a `maxAge` of at least a year
- an unknown key or a wrong type, as for every key of `fast.config.ts`

```
✗ fast.config.ts: security.csp.scriptSrc cannot contain 'unsafe-inline': it would let any injected inline script or style run. Fast covers its own inline content with nonces and hashes.
```

## Why

**Strict by default, because the framework owns the HTML.** Fast emits its own state
script, boot script, import map and style blocks, so it knows exactly which inline
content is legitimate and can mark each one. A framework that does not own the HTML
can only offer a strict policy as an option; Fast can make it the default, which is the
only way most apps end up with one.

**Additive, never a replacement.** Each source list you set is appended to its
directive's baseline. You cannot write a policy that drops `'strict-dynamic'` or the
nonce by accident, and adding one origin changes that one directive. Turning a
protection off is its own named setting (`csp: false`, `headers: false`, a header set to
`false`), so it is visible in review and in `fast config`.

**The same policy in dev and production.** A policy that only applies in production is
found broken in production. `fast dev` sends the same policy, adding only what Fast's
own tooling needs: `ws://` for the HMR and Studio sockets on the dev host, and Google
Fonts on Studio's own page. HSTS is the one header dev leaves out, since over plain http
it would lock the browser out of `localhost`.

**Hashes are recomputable.** Inline content Fast writes is byte-stable: the same page
rendered twice in `static` mode is byte-identical, so the hashes `fast build` records hold
for every visitor. The e2e sweep recomputes each block's sha256 from the served bytes and
checks it is in the header.

**Style attributes are allowed.** `<style>` blocks need the nonce or hash, but
`style="..."` attributes are allowed (`style-src-attr 'unsafe-inline'`): an attribute
cannot run script or select other elements, and server-rendered `style={{...}}` is how
most components set an inline style.

## How to use

Nothing, for a new app: `bun create fast` gives you the headers and the policy, with a
commented example in `fast.config.ts`:

```ts
// Security headers and a strict Content-Security-Policy are on by default.
// To load a script from another origin, list it here (additive, typed):
// security: {
//   csp: { scriptSrc: ["https://cdn.example.com"] },
// },
```

**Adding an origin.** Put it in the directive it is for. A third-party script usually
needs two: `scriptSrc` to load it and `connectSrc` for what it sends.

```ts
security: {
  csp: {
    scriptSrc: ["https://plausible.io"],
    connectSrc: ["https://plausible.io"],
  },
},
```

**Your own scripts.** A `<script src>` you write in JSX runs when its URL is on this
origin or on an origin `scriptSrc` lists. Fast decides that as the element renders, from
the prop's value, and gives it the response's nonce (or, on a hashed page, a small hashed
loader that inserts it). Everything else is blocked:

- an inline `<script>` body or `<style>` block in your JSX: move the code to a file in
  `public/` or a module, and the CSS to a stylesheet you import
- an event handler written as a string (`onclick="..."`) and a `javascript:` URL: pass a
  function, `onClick={() => ...}`. A handler prop with no value (`onClick={props.onClick}`
  when none was given) writes nothing
- a `<script src>` from an origin `scriptSrc` does not list
- any script, inline handler or `javascript:` URL in HTML you insert with the `innerHTML`
  prop (a CMS body, rendered Markdown), whatever it contains: wrapping it in
  `trustedHtml()` vouches for the markup, not for its scripts. See
  [inserting HTML](/docs/components/inserting-html)

**Trying the policy on an existing app.** `reportOnly: true` sends the same policy as
`Content-Security-Policy-Report-Only`: the browser reports each violation and blocks
nothing. Browsers ignore `frame-ancestors` in a report-only policy, so while it is on
the page can be framed: turn it back off once the reports are clean.

**Violations in development.** `fast dev` shows every violation in the error overlay and
prints it once in the terminal, naming the directive and what was blocked. It never
stops the page: dismiss the overlay and the page still works.

```
[fast] CSP violation: img-src blocked https://blocked.example/pixel.png on /. To allow it, add its origin to security.csp.imgSrc in fast.config.ts
```

**Violations in production.** `reportTo` adds `report-uri` and `report-to` to the policy
and a `Reporting-Endpoints` header, so browsers post reports there. Fast does not
receive them for you: point it at a route of yours or a reporting service.

**Request body cap.** A request body over `bodyLimit` (1 MiB by default) is answered
`413 Payload Too Large` before it is read: by its `Content-Length`, or, for a chunked
body, as soon as more than the cap has arrived. The cap covers route handlers, `rpc()`
calls, middleware and pages alike. A `Content-Length` that is not one plain number (a
duplicated header, say) is not trusted: the body is counted as it arrives. Studio's own
requests in `fast dev` are not capped.

The cap is also the memory bound. A body under it is held in memory whole, once per
request: Fast parses JSON for a handler before it runs, and a chunked body is collected
before the request is passed on. Raising it (`bodyLimit: 50 * 1_048_576` for an app that
takes uploads) raises what each concurrent request can hold; `bodyLimit: false` removes
the bound, so a body of any size is buffered whole.

**Hidden errors in production.** In `fast start`, a handler, loader, page, middleware or
`rpc()` that throws unexpectedly answers a 500 with `Internal Server Error` and a request
id: `{ error, requestId }` as JSON (`{ ok: false, error, requestId }` from `rpc()`), or a
plain page naming the id. The server log has the message, stack and cause under that id,
so a user's report can be matched to it. `throw error(status, message)` is not unexpected
and still sends its message. `fast dev` is unchanged: the message, and the error overlay
for a page. `hideErrors: false` sends the message from handlers, `rpc()` and middleware in
production too; a page that fails still shows a plain `Internal Server Error` page, without
the message or a request id.

```
[route] Error handling /api/orders, request 6f1c...: Error: password authentication failed
    at GET (routes/api/orders.ts:4:9)
Caused by: Error: connect ECONNREFUSED 10.0.0.5:5432
```

**CSRF tokens for forms.** A page on another site can send your server a form, or a body
with no `Content-Type` at all (`fetch` with `mode: "no-cors"`), and the browser sends your
visitor's cookies with it. So a POST, with or without a body, and a PUT, PATCH or DELETE
that carries a body, must carry the visitor's CSRF token when the body is form-encoded,
`multipart/form-data`, `text/plain` or untyped, or the request is refused with 403 before
any middleware or handler runs. A bodyless PUT, PATCH or DELETE needs no token: a
cross-site page cannot send those methods without the browser's preflight, and with no
body there is nothing forged. The route is matched first, so a method no handler takes
still answers 405. The token goes in a `_csrf` form field, or in the `X-Fast-Csrf` header
from script on your page (a bodyless POST, or an untyped body), and must match the
visitor's CSRF cookie. Content types are matched in any case and with any parameters.
`csrfToken()` from `@fast/core/server`
issues both: call it in the page's loader and render the value in a hidden input.

```tsx
import { CSRF_FIELD, csrfToken } from "@fast/core/server";

export function loader() {
  return { csrf: csrfToken() };
}

export default function Contact({ data }: { data: { csrf: string } }) {
  return (
    <form method="post" action="/contact">
      <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
      <textarea name="message" />
      <button type="submit">Send</button>
    </form>
  );
}
```

The form works with JavaScript off. The token is 256 random bits, and there is no secret
to configure. The cookie is `HttpOnly`, `SameSite=Lax` and `Path=/`:

| Mode                                                       | Cookie                       | Why                                                                                     |
| ---------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------- |
| `NODE_ENV=production` (`fast start`), or any https request | `__Host-fast-csrf`, `Secure` | The `__Host-` prefix stops a subdomain or a plain-http page from setting it             |
| Development over plain http (`fast dev`)                   | `fast-csrf`, no `Secure`     | Safari refuses a `Secure` cookie on `http://localhost`, and `__Host-` requires `Secure` |

A request with no CSRF cookie, or one of the wrong shape, is refused before its body is
read, so a large upload without a token is never buffered for the check.

With `@fast/session`'s database adapter, the token names the session it was issued for and
fails under any other: after a login or logout, render the form again for a fresh one.
With the cookie adapter the token is not bound, because that cookie is rewritten whenever
the session data changes and would break every open form.

A page that calls `csrfToken()` is per visitor, so a static, ISR or PPR page is not cached
(BYPASS), `fast build` does not pre-render it (the server renders it per request), and its
response is sent with `Cache-Control: private, no-store` and uncompressed, whether or not it
set the cookie. JSON needs no token: a cross-site page cannot send it without the browser's
preflight, and `rpc()` takes only JSON. Fast's own endpoints are not checked, and Studio's
path only while `fast dev` serves Studio.

A route whose sender has no token, such as a webhook, opts out on its own:

```ts
// routes/webhooks/payments.ts
import { route } from "@fast/core/server";
import { z } from "zod";

export const csrf = false;

export const POST = route(
  { body: z.object({ event: z.string(), amount: z.coerce.number() }) },
  async ({ body, request }) => {
    // verify the sender's signature (request.headers) here, then use body
  },
);
```

The form arrives in `body` as an object, checked against the schema (see [validation](/docs/server/validation#forms)).

`csrf: false` in `security` turns the check off for the whole app.

**Strict style attributes.** `styleAttributes: false` makes `style="..."` need the policy
too. Server-rendered `style={{...}}` then stops applying; use classes.

Limits:

- **Scripts created in the browser are trusted.** A script that Fast's runtime or your
  own client code creates (`document.createElement("script")`, a client-rendered page
  or a client navigation that renders a `<script src>`) runs under `'strict-dynamic'`
  whatever its origin. That is how `'strict-dynamic'` works; Fast does not repeat the
  origin check in the browser.
- **The hashed loader does not keep `defer` timing.** On a `static`, `isr` or `ppr` page an
  external `<script src defer>` is inserted by the loader, in document order with the
  page's other scripts, which can be before the document finishes parsing. `async` is kept.
- **An app-set CSP header is left alone.** A route or middleware that sets its own
  `Content-Security-Policy` (or the report-only one, with `reportOnly`) keeps it, as it
  does every header it sets. That policy has no nonce or hashes for the page, so the
  browser blocks Fast's scripts and the page does not hydrate. `fast dev` warns once per
  path. Add sources with `security.csp` instead.
- **Off is off.** `csp: false` sends no policy; `headers: false` sends none of the other
  headers. A header set to `false` by name leaves just that one out.

## Compared with

|                        | Fast                                             | Next.js                                         | Astro                                 | TanStack Start              |
| ---------------------- | ------------------------------------------------ | ----------------------------------------------- | ------------------------------------- | --------------------------- |
| CSP by default         | Strict, nonce or hash, no `'unsafe-inline'`      | None                                            | None; hash-based CSP is opt-in config | None                        |
| Nonces                 | Per response, automatic                          | By hand in middleware; forces dynamic rendering | Not used                              | By hand                     |
| Static pages           | Hashes of the served bytes                       | No nonce possible without dynamic rendering     | Hashes                                | By hand                     |
| Other security headers | Sent by default, typed config                    | By hand in `next.config` `headers()`            | By hand                               | By hand                     |
| Relaxing               | Additive source lists, typed; named off switches | You write the policy string                     | Config lists                          | You write the policy string |
| Violations in dev      | Overlay and terminal                             | Browser console                                 | Browser console                       | Browser console             |

## Examples

A CDN script, with its own origin trusted and nothing else changed:

```ts
// fast.config.ts
export default defineConfig({
  security: { csp: { scriptSrc: ["https://cdn.example.com"] } },
});
```

```tsx
// routes/_layout.tsx
<script src="https://cdn.example.com/widget.js" async></script>
```

```
script-src 'nonce-...' 'strict-dynamic' 'self' https: https://cdn.example.com
```

Images from a CDN and a realtime service:

```ts
security: {
  csp: {
    imgSrc: ["https://images.example.com"],
    connectSrc: ["wss://realtime.example.com"],
  },
},
```

Letting one partner frame the page:

```ts
security: { csp: { frameAncestors: ["https://partner.example.com"] } },
```

Allowing the camera for this origin, and HSTS with preload:

```ts
security: {
  headers: {
    permissionsPolicy: { camera: ["self"] },
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
  },
},
```

Checking what a page gets:

```bash
curl -sI localhost:3000/ | grep -i -E "content-security|x-content|referrer|permissions|cross-origin"
```
