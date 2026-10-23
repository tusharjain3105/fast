import { describe, expect, it } from "bun:test";

import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";
import { ERROR_OVERLAY_SCRIPT, renderErrorPage } from "../src/error-overlay";

describe("renderErrorPage", () => {
  it("returns an HTML page containing the error message", () => {
    const html = renderErrorPage(new Error("boom happened"));
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Server render error");
    expect(html).toContain("boom happened");
  });

  it("escapes HTML in the error message (no injection)", () => {
    const html = renderErrorPage(new Error("<img src=x onerror=alert(1)>"));
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("wraps non-Error throws", () => {
    const html = renderErrorPage("plain string failure");
    expect(html).toContain("plain string failure");
  });

  it("linkifies file:line:col references in the stack as vscode:// links", () => {
    const err = new Error("with stack");
    err.stack = "Error: with stack\n    at fn (/Users/x/app/routes/page.tsx:12:5)";
    const html = renderErrorPage(err);
    expect(html).toContain('href="vscode://file/');
    expect(html).toContain("page.tsx:12:5");
  });
});

describe("ERROR_OVERLAY_SCRIPT", () => {
  it("installs global error + rejection handlers and a dismissable overlay", () => {
    expect(ERROR_OVERLAY_SCRIPT).toContain(`<script${_INLINE_MARK}>`);
    expect(ERROR_OVERLAY_SCRIPT).toContain('addEventListener("error"');
    expect(ERROR_OVERLAY_SCRIPT).toContain('addEventListener("unhandledrejection"');
    expect(ERROR_OVERLAY_SCRIPT).toContain("fast-error-overlay");
    expect(ERROR_OVERLAY_SCRIPT).toContain("Dismiss");
  });
});
