// Dev-server hot updates.
//
// Every file change used to send "reload", and the client answered with
// location.reload(). That is a full navigation: the document is torn down and
// rebuilt, which flickers, and every state() and store() is destroyed with it,
// so the page comes back at its server-rendered initial values. For a stylesheet
// edit none of that is necessary.

import { describe, expect, it } from "bun:test";

import { clientScript, encode, messageForChange, styleTag } from "../src/hmr";

describe("messageForChange", () => {
  it("asks for a css swap when a stylesheet changes", () => {
    expect(messageForChange("global.css")).toEqual({ kind: "css", href: "global.css" });
  });

  it("keeps nested stylesheet paths intact", () => {
    expect(messageForChange("_ui/card.css")).toEqual({ kind: "css", href: "_ui/card.css" });
  });

  it("matches the extension case-insensitively", () => {
    expect(messageForChange("Theme.CSS").kind).toBe("css");
  });

  it("reloads for anything that is not a stylesheet", () => {
    expect(messageForChange("page.tsx")).toEqual({ kind: "reload" });
    expect(messageForChange("route.ts")).toEqual({ kind: "reload" });
  });

  it("does not treat a file that merely contains .css as a stylesheet", () => {
    // "styles.css.ts" is a TypeScript module, and swapping it as a stylesheet
    // would leave the page running the old code with no reload to correct it.
    expect(messageForChange("styles.css.ts")).toEqual({ kind: "reload" });
  });
});

describe("encode", () => {
  it("keeps the plain reload message, so an older client still understands it", () => {
    expect(encode({ kind: "reload" })).toBe("reload");
  });

  it("prefixes a css swap with its kind", () => {
    expect(encode({ kind: "css", href: "global.css" })).toBe("css:global.css");
  });
});

describe("styleTag", () => {
  it("records the source so the client can find the tag to swap", () => {
    expect(styleTag("pages/global.css", "body{color:red}")).toBe(
      '<style data-ssr-style data-href="pages/global.css">body{color:red}</style>',
    );
  });

  it("escapes a quote in the path rather than breaking out of the attribute", () => {
    expect(styleTag('a".css', "x{}")).toContain('data-href="a&quot;.css"');
  });
});

describe("clientScript", () => {
  const script = clientScript("/__fast_hmr");

  it("connects to the given path", () => {
    expect(script).toContain("/__fast_hmr");
  });

  it("swaps the stylesheet instead of reloading on a css message", () => {
    expect(script).toContain("css:");
    expect(script).toContain("data-href");
  });

  it("finds the tag dev actually creates, which is keyed by id not data-href", () => {
    // An imported stylesheet is served as a JS module that creates
    // <style id="/pages/global.css">. Looking only for data-href finds nothing
    // and every style edit falls through to a reload.
    expect(script).toContain("getElementById");
  });

  it("busts the cache when refetching, or the swap fetches the old bytes", () => {
    expect(script).toMatch(/[?&]t=/);
  });

  it("falls back to a reload when the changed stylesheet is not on the page", () => {
    // A newly imported stylesheet has no tag to swap, and the page needs the
    // server to render one.
    expect(script).toContain("location.reload()");
  });

  it("does not reload in a loop while the server is down", () => {
    // The old onclose scheduled an unconditional reload every second, so a
    // restarting dev server flickered repeatedly. Reconnect instead, and reload
    // once only after the socket is actually back.
    expect(script).not.toMatch(/onclose[\s\S]{0,200}location\.reload\(\)/);
  });
});
