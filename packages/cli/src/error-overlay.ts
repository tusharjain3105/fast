// ---------------------------------------------------------------------------
// Dev error overlay (PRD-34.5). Pure module — no CLI side effects — so it can be
// unit-tested. Provides:
//   - renderErrorPage(error): a full HTML page returned on SSR render errors
//   - ERROR_OVERLAY_SCRIPT: a client script that shows a full-screen overlay on
//     uncaught client errors / unhandled rejections and CSP violations
// ---------------------------------------------------------------------------

import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";
import { CSP_REPORT_PATH } from "./csp-violations";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Best-effort: turn `file:line:col` references in a stack into clickable
// vscode:// links so DevTools/editor jump-to-source works in dev.
function linkifyStack(stack: string): string {
  const escaped = escapeHtml(stack);
  return escaped.replace(
    /((?:\/|[A-Za-z]:\\)[^\s):]+):(\d+):(\d+)/g,
    (_m, file: string, line: string, col: string) =>
      `<a href="vscode://file/${file}:${line}:${col}">${file}:${line}:${col}</a>`,
  );
}

const OVERLAY_STYLE =
  "position:fixed;inset:0;z-index:2147483647;background:#1a1a1a;color:#e6e6e6;" +
  "font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;padding:2rem;overflow:auto;";

/**
 * Full HTML page rendered when an SSR render throws in dev. Shows the error
 * message prominently and the (source-mapped) stack. Styled by one marked style
 * block, sealed with the response's nonce: style attributes are blocked under
 * styleAttributes: false.
 */
export function renderErrorPage(error: unknown): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const message = escapeHtml(err.message || "Unknown error");
  const stack = linkifyStack(err.stack ?? "");
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Fast — Server Error</title>
<style${_INLINE_MARK}>
body { margin: 0; }
.fast-error { ${OVERLAY_STYLE} }
.fast-error h1 { color: #ff6b6b; margin: 0 0 .5rem; }
.fast-error pre { white-space: pre-wrap; }
.fast-error .message { color: #ff9e9e; font-weight: 600; }
.fast-error .stack { opacity: .85; }
</style></head>
<body>
  <div class="fast-error">
    <h1>Server render error</h1>
    <pre class="message">${message}</pre>
    <pre class="stack">${stack}</pre>
  </div>
</body>
</html>`;
}

/**
 * Client script injected into the head of every dev page. Installs global handlers
 * that render a dismissable full-screen overlay on uncaught errors and rejections,
 * and on CSP violations (PRD-77 FR5), each of which it also posts to the dev
 * server for the terminal. In the head so a violation while the page parses is
 * caught. Reported, never fatal: the page keeps running behind the overlay.
 */
export const ERROR_OVERLAY_SCRIPT = `<script${_INLINE_MARK}>
(function(){
  function mount(el){
    if (document.body) { document.body.appendChild(el); return; }
    document.addEventListener("DOMContentLoaded", function(){ document.body.appendChild(el); }, { once: true });
  }
  function show(title, message, stack){
    var existing = document.getElementById("fast-error-overlay");
    if (existing) existing.remove();
    var el = document.createElement("div");
    el.id = "fast-error-overlay";
    // Styled through CSSOM: a style attribute is blocked under styleAttributes: false.
    el.style.cssText = "${OVERLAY_STYLE}";
    var h = document.createElement("h1");
    h.style.color = "#ff6b6b"; h.style.margin = "0 0 .5rem"; h.textContent = title;
    var m = document.createElement("pre");
    m.style.color = "#ff9e9e"; m.style.whiteSpace = "pre-wrap"; m.style.fontWeight = "600";
    m.textContent = message || "";
    var s = document.createElement("pre");
    s.style.whiteSpace = "pre-wrap"; s.style.opacity = ".85"; s.textContent = stack || "";
    var btn = document.createElement("button");
    btn.textContent = "Dismiss"; btn.style.marginTop = "1rem";
    btn.onclick = function(){ el.remove(); };
    el.appendChild(h); el.appendChild(m); el.appendChild(s); el.appendChild(btn);
    mount(el);
  }
  // For what the dev server reports into a page, such as endpoints without a schema.
  window.__fastShowError = show;
  window.addEventListener("error", function(e){
    show("Client error", e.message, e.error && e.error.stack);
  });
  window.addEventListener("unhandledrejection", function(e){
    var r = e.reason;
    // A failed server call is the mini studio's error card when it is on the page (PRD-85).
    if (window.__fastServerFailure && window.__fastServerFailure(r)) return;
    show("Unhandled rejection", r && r.message ? r.message : String(r), r && r.stack);
  });

  var violations = [], seen = {};
  function where(v){
    var at = v.source ? v.source + (v.line ? ":" + v.line + (v.column ? ":" + v.column : "") : "") : v.document;
    return v.directive + " at " + at + (v.sample ? "\\n  " + v.sample : "");
  }
  // A violation an extension's injected code caused is not the app's to fix.
  var EXTENSION = /^(?:chrome-extension|moz-extension|safari-web-extension):/i;
  document.addEventListener("securitypolicyviolation", function(e){
    if (EXTENSION.test(e.sourceFile || "") || EXTENSION.test(e.blockedURI || "")) return;
    var v = {
      directive: e.effectiveDirective || e.violatedDirective,
      blocked: e.blockedURI || "inline",
      document: e.documentURI,
      source: e.sourceFile,
      line: e.lineNumber,
      column: e.columnNumber,
      sample: e.sample,
      disposition: e.disposition
    };
    var key = [v.directive, v.blocked, v.source, v.line, v.column].join("|");
    if (seen[key]) return;
    seen[key] = true;
    violations.push(v);
    fetch(${JSON.stringify(CSP_REPORT_PATH)}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(v),
      keepalive: true
    }).catch(function(){});
    show(
      "Content Security Policy: " + violations.length + (violations.length === 1 ? " violation" : " violations"),
      violations.map(function(x){
        return x.directive + " blocked " + x.blocked + (x.disposition === "report" ? " (report only, not blocked)" : "");
      }).join("\\n"),
      violations.map(where).join("\\n")
    );
  });
})();
</script>`;
