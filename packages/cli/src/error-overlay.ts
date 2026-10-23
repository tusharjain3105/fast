// ---------------------------------------------------------------------------
// Dev error overlay (PRD-34.5). Pure module — no CLI side effects — so it can be
// unit-tested. Provides:
//   - renderErrorPage(error): a full HTML page returned on SSR render errors
//   - ERROR_OVERLAY_SCRIPT: a client script that shows a full-screen overlay on
//     uncaught client errors / unhandled rejections
// ---------------------------------------------------------------------------

import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";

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
 * message prominently and the (source-mapped) stack.
 */
export function renderErrorPage(error: unknown): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const message = escapeHtml(err.message || "Unknown error");
  const stack = linkifyStack(err.stack ?? "");
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Fast — Server Error</title></head>
<body style="margin:0">
  <div style="${OVERLAY_STYLE}">
    <h1 style="color:#ff6b6b;margin:0 0 .5rem">Server render error</h1>
    <pre style="color:#ff9e9e;white-space:pre-wrap;font-weight:600">${message}</pre>
    <pre style="white-space:pre-wrap;opacity:.85">${stack}</pre>
  </div>
</body>
</html>`;
}

/**
 * Client script injected into the dev HTML shell. Installs global handlers that
 * render a dismissable full-screen overlay on uncaught errors / rejections.
 */
export const ERROR_OVERLAY_SCRIPT = `<script${_INLINE_MARK}>
(function(){
  function show(title, message, stack){
    var existing = document.getElementById("fast-error-overlay");
    if (existing) existing.remove();
    var el = document.createElement("div");
    el.id = "fast-error-overlay";
    el.setAttribute("style", "${OVERLAY_STYLE}");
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
    document.body.appendChild(el);
  }
  window.addEventListener("error", function(e){
    show("Client error", e.message, e.error && e.error.stack);
  });
  window.addEventListener("unhandledrejection", function(e){
    var r = e.reason;
    show("Unhandled rejection", r && r.message ? r.message : String(r), r && r.stack);
  });
})();
</script>`;
