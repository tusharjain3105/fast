import { describe, expect, it } from "bun:test";

import { stripServerExports } from "../../compiler/src/index";
import { detectRenderMode } from "../../core/src/ssr/auto-detect";

/**
 * PRD-38: render-mode detection must read the page, not the handler.
 *
 * `detectRenderMode` infers a mode from page source: a `Fast.server` reference
 * forces `ssr`, param-only reactivity allows `isr`, no reactivity at all is
 * `static`. Once a handler lives in the same file, that source contains the
 * handler body too, and a `Fast.server.session` read inside `GET` would drag an
 * otherwise-static page down to per-request rendering.
 *
 * `detectRenderMode` is currently exported but never called: the CLI reads the
 * explicit `renderMode` export instead. These tests exist so that whenever it
 * is wired up, it is wired to the stripped source. Without them the trap is
 * invisible until someone wonders why their static page stopped being static.
 */

const PAGE_STATIC = `export default function Page() {
  return <div>nothing reactive here</div>;
}`;

const HANDLER_USING_SERVER = `export const GET = () => {
  const user = Fast.server.session;
  return { user };
};`;

describe("detectRenderMode against a unified route file", () => {
  it("reads static for a page with no reactivity", () => {
    expect(detectRenderMode(PAGE_STATIC)).toBe("static");
  });

  it("is dragged to ssr by a handler in the same file", () => {
    // The hazard, stated plainly.
    const unified = `${HANDLER_USING_SERVER}\n${PAGE_STATIC}`;
    expect(detectRenderMode(unified)).toBe("ssr");
  });

  it("stays static once the handler is stripped", () => {
    const unified = `${HANDLER_USING_SERVER}\n${PAGE_STATIC}`;
    const { code } = stripServerExports("page.tsx", unified);
    expect(detectRenderMode(code)).toBe("static");
  });

  it("still reads ssr when the page itself touches Fast.server", () => {
    // Stripping must not hide a genuine reason to render per request.
    const page = `export default function Page() {
  const user = Fast.server.session;
  return <div>{user}</div>;
}`;
    const { code } = stripServerExports("page.tsx", `${HANDLER_USING_SERVER}\n${page}`);
    expect(detectRenderMode(code)).toBe("ssr");
  });

  it("still reads isr for a param-only page beside a handler", () => {
    const page = `export default function Page() {
  return <div>{url.params.id}</div>;
}`;
    const { code } = stripServerExports("page.tsx", `${HANDLER_USING_SERVER}\n${page}`);
    expect(detectRenderMode(code)).toBe("isr");
  });
});
