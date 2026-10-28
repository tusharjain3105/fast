# PRD-93 solution note

Done: merged as `6c5fa8a` (commits `93dd5ad`, `b90b3a6`, `f2e67e8`, `32cefcf`).

## What shipped

- Same-page hash links (`#x`, `/same#x`) are left to the browser; `url.hash` follows `hashchange`
  without remounting the page.
- Cross-page links with a hash scroll only after the Outlet reports the new page settled, for every
  route kind (client, `navigation = "server"`, loader), with a 5 s wait for a target that renders late.
- User input (wheel, touchmove, keydown, pointerdown) from the start of `navigate()`, a popstate, a
  same-page hash click or a later navigation cancels a pending scroll.
- While a page is loading, every same-origin link click is intercepted, so a double click cannot let
  the browser jump the old page.

## What running it found

- Review 1: the scroll ran before server-nav and loader pages arrived and hit the old page's
  element when ids were shared. Review 2: a double click mid-fetch let the browser jump the old
  page. Both reproduced in Chromium and fixed with tests.
- Accepted gap: a newly mounted nested layout reports settled before its inner page arrives; only
  hand-registered nested layout arrays hit it (the file router has one root layout).
- A hung fetch leaves its hash scroll pending (there is no fetch timeout; older behaviour).
