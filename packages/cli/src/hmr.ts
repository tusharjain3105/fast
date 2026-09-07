// Dev-server hot updates.
//
// A stylesheet edit does not need a page reload. Reloading tears the document
// down and rebuilds it, which flickers, and it destroys every state() and
// store() along with it, so the page returns at its server-rendered initial
// values. Swapping the stylesheet's text leaves the DOM and the signal graph
// exactly where they were.
//
// Anything that is not a stylesheet still reloads. Real module replacement
// needs an instance registry the framework does not have yet.

/**
 * Files an editor writes beside the one you saved.
 *
 * Saving is often not a single write. Editors write a sidecar and rename it
 * over the target, or leave a backup behind, and the watcher reports those
 * names too. A name that is not a stylesheet asks for a full reload, and that
 * reload then wins the debounce over the real stylesheet change arriving a
 * millisecond later, so every style edit reloaded the page for anyone whose
 * editor saves that way.
 */
const IGNORED = [
  /~$/, // backup copy
  /\.tmp[0-9]*$/i, // atomic save target
  /\.sw[a-z]$/i, // vim swap
  /^\.#/, // emacs lock
  /^#.*#$/, // emacs autosave
  /___jb_(tmp|old)___$/, // JetBrains
  /^4913$/, // vim's writability probe
  /^\.DS_Store$/,
];

/** True when a change to `filename` is an editor artefact, not a source edit. */
export function shouldIgnore(filename: string): boolean {
  // The basename decides: a directory called "tmp" holds real source.
  const base = filename.split("/").pop() ?? filename;
  return IGNORED.some((pattern) => pattern.test(base));
}

export type HmrMessage = { kind: "reload" } | { kind: "css"; href: string };

/** Decides what a change to `filename` requires of the browser. */
export function messageForChange(filename: string): HmrMessage {
  // Match the extension, not a substring: "styles.css.ts" is a TypeScript
  // module, and swapping it as a stylesheet would leave the page running the
  // old code with no reload to correct it.
  const isStylesheet = /\.css$/i.test(filename);
  return isStylesheet ? { kind: "css", href: filename } : { kind: "reload" };
}

/** Serialises a message for the socket. Plain "reload" is kept as-is. */
export function encode(message: HmrMessage): string {
  return message.kind === "reload" ? "reload" : `css:${message.href}`;
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * An SSR style tag carrying its source path.
 *
 * Dev inlines stylesheets rather than linking them, so without the path there
 * is nothing on the page identifying which tag a changed file produced.
 */
export function styleTag(href: string, css: string): string {
  return `<style data-ssr-style data-href="${escapeAttribute(href)}">${css}</style>`;
}

/**
 * The script injected into every dev HTML response.
 *
 * On a css message it refetches that stylesheet and replaces the matching
 * tag's text. On anything else, and on a stylesheet the page does not already
 * carry, it reloads.
 *
 * The socket reconnects with backoff rather than reloading on close. The
 * previous version scheduled an unconditional reload one second after any
 * disconnect, so a dev server that took a moment to restart reloaded the page
 * repeatedly, which reads as flickering rather than as one refresh.
 */
export function clientScript(hmrPath: string): string {
  return `<script>
(function(){
  var RETRY_MIN = 250, RETRY_MAX = 5000;
  var retry = RETRY_MIN, sawDisconnect = false;

  function findStyle(href){
    // Dev serves an imported stylesheet as a JS module that creates
    // <style id="/pages/global.css">, so the id is the request path.
    var byId = document.getElementById('/' + href);
    if (byId !== null && byId.tagName === 'STYLE') return { el: byId, path: '/' + href };
    var all = document.querySelectorAll('style[id], style[data-ssr-style][data-href]');
    for (var i = 0; i < all.length; i++) {
      var path = all[i].getAttribute('data-href') || all[i].id || '';
      if (path === href || path.endsWith('/' + href)) {
        return { el: all[i], path: path.charAt(0) === '/' ? path : '/' + path };
      }
    }
    return null;
  }

  function swapCss(href){
    var found = findStyle(href);
    // A stylesheet the page is not already carrying needs the server to render
    // or import it, and only a reload does that.
    if (found === null) { location.reload(); return; }
    fetch(found.path + '?t=' + Date.now())
      .then(function(r){ return r.ok ? r.text() : null; })
      .then(function(css){
        if (css === null) { location.reload(); return; }
        found.el.textContent = css;
      })
      .catch(function(){ location.reload(); });
  }

  function connect(){
    var ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + ${JSON.stringify(hmrPath)});
    ws.onopen = function(){
      retry = RETRY_MIN;
      // The server restarted while we were away, so the page is stale.
      if (sawDisconnect) { sawDisconnect = false; location.reload(); }
    };
    ws.onmessage = function(e){
      var data = String(e.data);
      if (data.indexOf('css:') === 0) { swapCss(data.slice(4)); return; }
      if (data === 'reload') location.reload();
    };
    ws.onclose = function(){
      sawDisconnect = true;
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, RETRY_MAX);
    };
    ws.onerror = function(){ try { ws.close(); } catch (_) {} };
  }
  connect();
})();
</script>`;
}
