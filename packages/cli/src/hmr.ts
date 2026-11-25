// Dev-server hot updates.
//
// A stylesheet edit does not need a page reload. Reloading tears the document
// down and rebuilds it, which flickers, and it destroys every state() and
// store() along with it, so the page returns at its server-rendered initial
// values. Swapping the stylesheet's text leaves the DOM and the signal graph
// exactly where they were.
//
// A component edit re-imports the modules the change affected and swaps the
// mounted instances in place, carrying their live values across. Anything the
// swap cannot vouch for still reloads, which is where every change started.

import { _PER_REQUEST_MARK } from "../../core/src/ssr/inline-sources";
import { DEV_ROUTES_HOOK } from "./routes-object-delivery";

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

export type HmrMessage =
  | { kind: "reload" }
  | { kind: "css"; href: string }
  /**
   * Re-import these modules and swap the components they export.
   *
   * `version` is shared by every module in one update. The browser caches a
   * module by URL, so a fresh importer would otherwise be handed the cached
   * copy of the dependency you just edited; stamping the whole set with one
   * version gives the update a consistent view of itself.
   *
   * `styles` are the stylesheets the project generates from its source, which
   * the browser has to refetch alongside the swap. Tailwind builds its output
   * from the class names it scans out of every file, so editing a component can
   * add a rule the loaded stylesheet does not have.
   */
  | { kind: "update"; modules: string[]; version: string; styles: string[] };

/** Serialises a message for the socket. Plain "reload" is kept as-is. */
export function encode(message: HmrMessage): string {
  switch (message.kind) {
    case "reload":
      return "reload";
    case "css":
      return `css:${message.href}`;
    case "update":
      // The separator is written even with no stylesheets, so the client reads
      // every update the same way rather than branching on the message's shape.
      return `update:${message.version}:${message.modules.join(",")}:${message.styles.join(",")}`;
  }
}

/** The part of the import graph a change plan needs. */
export interface ModuleGraph {
  affectedBy(module: string): string[];
  reloadOnly(module: string): boolean;
}

// Only a module can be re-imported (a .md file compiles to one, PRD-164). A .json or an
// image is a reload.
const MODULE_EXTENSION = /\.([jt]sx?|md)$/;

/**
 * What a change to `filename` (relative to the routes directory, whose
 * project-relative name is `routesName`) requires.
 *
 * Anything the update path cannot answer for falls back to a reload, which is
 * what every change did before, so the worst case is today's behaviour.
 */
export function planChange(
  filename: string,
  graph: ModuleGraph,
  version: string,
  generatedStyles: readonly string[] = [],
  routesName = "routes",
): HmrMessage {
  // Match the extension, not a substring: "styles.css.ts" is a TypeScript
  // module, and swapping it as a stylesheet would leave the page running the
  // old code with no reload to correct it.
  if (/\.css$/i.test(filename)) return { kind: "css", href: filename };
  if (!MODULE_EXTENSION.test(filename)) return { kind: "reload" };

  return planModule(`${routesName}/${filename}`, graph, version, generatedStyles);
}

function planModule(
  moduleId: string,
  graph: ModuleGraph,
  version: string,
  generatedStyles: readonly string[],
): HmrMessage {
  const modules = graph.affectedBy(moduleId);
  // A .server module never reaches the browser, so there is nothing mounted to
  // replace, and its importers need the server's new behaviour rather than a
  // new copy of their own code. Same for route and websocket handlers.
  if (modules.some((module) => graph.reloadOnly(module))) return { kind: "reload" };
  return { kind: "update", modules, version, styles: [...generatedStyles] };
}

// Never source the app runs: dependencies, generated output, test reports.
const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "test-results",
  "playwright-report",
]);

/**
 * True when a change to `path` (project-relative) outside the routes directory
 * is worth planning. The routes directory has its own watcher.
 *
 * Only modules and stylesheets pass. Anything else beside the app, a SQLite file
 * or its WAL above all, changes on every query, and planning it would reload the
 * page each time.
 */
export function watchesOutsideRoutes(
  path: string,
  routesName: string,
  publicName: string,
): boolean {
  if (shouldIgnore(path)) return false;
  if (path === routesName || path.startsWith(`${routesName}/`)) return false;
  if (path === publicName || path.startsWith(`${publicName}/`)) return false;
  const dirs = path.split("/").slice(0, -1);
  if (dirs.some((dir) => dir.startsWith(".") || SKIPPED_DIRS.has(dir))) return false;
  if (path.endsWith(".d.ts")) return false;
  return MODULE_EXTENSION.test(path) || /\.css$/i.test(path);
}

/**
 * What a change to `path`, a project-relative file outside the routes
 * directory, requires. Null when the running app never loaded it: a test, a
 * script or a seed file is not on the page, and reloading for it is noise.
 *
 * `loaded` says who has the module: the browser through the import graph, the
 * server through its module cache.
 */
export function planProjectChange(
  path: string,
  graph: ModuleGraph,
  version: string,
  generatedStyles: readonly string[],
  loaded: { browser: boolean; server: boolean },
): HmrMessage | null {
  // A stylesheet the page never imported has nothing to swap.
  if (/\.css$/i.test(path)) return loaded.browser ? { kind: "css", href: path } : null;
  if (loaded.browser) return planModule(path, graph, version, generatedStyles);
  // The server renders through it, so the page changes, but no browser copy exists to swap.
  if (loaded.server) return { kind: "reload" };
  return null;
}

// Static imports, re-exports, and dynamic imports, in that order.
const SPECIFIER =
  /((?:import|export)\b[^'"]*?\bfrom\s*['"]|import\s*['"]|import\s*\(\s*['"])([^'"]+)(['"])/g;

/**
 * Adds `?v=` to every project import in `code`.
 *
 * Re-importing an edited module is not enough on its own. Its importers hold
 * bindings to the copy the browser already cached, and asking for that URL
 * again returns the cache rather than the file you just saved. A version query
 * makes it a different URL, so the whole affected set loads fresh together.
 *
 * The framework is deliberately excluded. A versioned @fast/core is a second
 * copy of the module holding the instance registry, and a swap against an
 * empty registry finds nothing mounted and falls back to a reload every time.
 */
export function stampImports(code: string, version: string): string {
  return code.replace(SPECIFIER, (match, prefix: string, specifier: string, suffix: string) => {
    const isProjectModule =
      specifier.startsWith("/") &&
      !specifier.startsWith("/@fast/") &&
      !specifier.startsWith("/@npm/");
    if (!isProjectModule) return match;
    const separator = specifier.includes("?") ? "&" : "?";
    return `${prefix}${specifier}${separator}v=${version}${suffix}`;
  });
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
 * is nothing on the page identifying which tag a changed file produced. The id
 * is the one the client's `?import` CSS module looks up, so on hydration it
 * adopts this tag instead of appending a second copy.
 *
 * It wears the response's nonce on every page, hashed ones included (PRD-77): the
 * client rewrites its text on an edit, which a hash of the old text would block.
 */
export function styleTag(href: string, css: string): string {
  const path = escapeAttribute(href);
  return `<style id="/${path}" data-ssr-style data-href="${path}"${_PER_REQUEST_MARK}>${css}</style>`;
}

/**
 * The JS module dev serves for a `?import` stylesheet: it adopts the server's
 * style tag by id, or adds one.
 *
 * Only a `<style>` with that id counts (PRD-163): innerHTML content can hold any
 * element with `id="/routes/global.css"`, and writing the CSS into it would wipe
 * that content and leave the page unstyled.
 */
export function cssImportModule(id: string, css: string): string {
  return `const id = ${JSON.stringify(id)};
const css = ${JSON.stringify(css)};
let el = null;
for (const style of document.querySelectorAll("style[id]")) {
  if (style.id === id) { el = style; break; }
}
if (!el) {
  el = document.createElement('style');
  el.id = id;
  // The page's CSP admits a style block by its nonce; a page with one lends it.
  const nonced = document.querySelector("style[nonce], script[nonce]");
  if (nonced && nonced.nonce) el.nonce = nonced.nonce;
  document.head.appendChild(el);
}
// The server usually inlined this already; rewriting identical text restyles the page for nothing.
if (el.textContent !== css) el.textContent = css;
export default undefined;
`;
}

/**
 * The script injected into every dev HTML response.
 *
 * On a css message it refetches that stylesheet and replaces the matching
 * tag's text. On anything else, and on a stylesheet the page does not already
 * carry, it reloads.
 *
 * An update refetches the stylesheets the message names as well as swapping the
 * modules, because a generated stylesheet is derived from the source that just
 * changed and the copy the page is holding predates the edit.
 *
 * The socket reconnects with backoff rather than reloading on close. The
 * previous version scheduled an unconditional reload one second after any
 * disconnect, so a dev server that took a moment to restart reloaded the page
 * repeatedly, which reads as flickering rather than as one refresh.
 *
 * It wears the response's nonce on hashed pages too, so a style a CSS import adds
 * always has one to borrow (PRD-77).
 */
export function clientScript(hmrPath: string): string {
  return `<script${_PER_REQUEST_MARK}>
(function(){
  var RETRY_MIN = 250, RETRY_MAX = 5000;
  var retry = RETRY_MIN, sawDisconnect = false;

  function findStyle(href){
    // Dev serves an imported stylesheet as a JS module that creates
    // <style id="/routes/global.css">, so the id is the request path.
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

  function refreshStyles(hrefs){
    for (var i = 0; i < hrefs.length; i++) refreshStyle(hrefs[i]);
  }

  // A generated stylesheet rebuilt because a component changed. Unlike a
  // stylesheet edit, the developer did not touch this file and the page may
  // legitimately not carry it, so every failure here is silent: reloading would
  // undo the swap that the update is in the middle of applying.
  function refreshStyle(href){
    var found = findStyle(href);
    if (found === null) return;
    fetch(found.path + '?t=' + Date.now())
      .then(function(r){ return r.ok ? r.text() : null; })
      .then(function(css){ if (css !== null) found.el.textContent = css; })
      .catch(function(){});
  }

  // The overlay showing a compile error an update met, until an update goes through
  // (PRD-164). Held by element: an overlay that replaced it is another error, and stays.
  var compileErrorOverlay = null;

  function applyUpdate(version, modules, styles){
    // Started before the swap, not after: the stylesheet and the modules are
    // independent fetches, and the rebuilt CSS should be in the document by the
    // time the new DOM paints.
    refreshStyles(styles);
    // The framework is imported unversioned on purpose: the registry of mounted
    // instances lives in a module, and a versioned copy of it is empty.
    var loads = modules.map(function(m){ return import('/' + m + '?v=' + version); });
    loads.push(import('/@fast/core/hmr/apply.ts'));
    Promise.all(loads).then(function(loaded){
      var apply = loaded.pop();
      var outcome = apply.applyHotUpdate(loaded);
      if (outcome.reload) {
        if (outcome.reason) console.info('[fast] reloading: ' + outcome.reason);
        location.reload();
        return;
      }
      if (compileErrorOverlay !== null) {
        if (compileErrorOverlay.isConnected) compileErrorOverlay.remove();
        compileErrorOverlay = null;
      }
      console.info('[fast] updated ' + outcome.swapped + ' component(s)');
      // Studio's bridge (PRD-85) reports it; without the bridge nobody listens.
      window.dispatchEvent(new CustomEvent('fast:hmr', {
        detail: { modules: modules, swapped: outcome.swapped, kept: outcome.kept }
      }));
    }).catch(function(err){
      // An edit that does not compile: the page stays as it was, with the compiler's
      // message on the overlay, and the fix arrives as the next update.
      if (err && err.cause === 'fast-compile-error' && window.__fastShowError) {
        window.__fastShowError('Compile error', err.message, '');
        compileErrorOverlay = document.getElementById('fast-error-overlay');
        return;
      }
      // A syntax error in the edit, a module that 404s, a component that threw
      // while rebuilding. A reload shows the real error rather than leaving the
      // page on code the developer has already changed.
      console.info('[fast] reloading: ' + (err && err.message ? err.message : 'update failed'));
      location.reload();
    });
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
      if (data.indexOf('notice:') === 0) { console.warn('[fast] ' + data.slice(7)); return; }
      if (data.indexOf('css:') === 0) { swapCss(data.slice(4)); return; }
      // A route file was added, renamed or removed: the routes object takes the new map
      // (PRD-161). A page that never loaded it has no installer, and nothing to update.
      if (data.indexOf('routes:') === 0) {
        var installRoutes = window[${JSON.stringify(DEV_ROUTES_HOOK)}];
        if (typeof installRoutes === 'function') installRoutes(JSON.parse(data.slice(7)));
        return;
      }
      if (data.indexOf('update:') === 0) {
        var rest = data.slice(7);
        var afterVersion = rest.indexOf(':');
        var version = rest.slice(0, afterVersion);
        var body = rest.slice(afterVersion + 1);
        var afterModules = body.lastIndexOf(':');
        var styles = body.slice(afterModules + 1);
        applyUpdate(
          version,
          body.slice(0, afterModules).split(','),
          styles === '' ? [] : styles.split(',')
        );
        return;
      }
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

/**
 * Combines a queued message with a newly arrived one.
 *
 * File changes are debounced, because one save fires several OS events and
 * "save all" writes several files. The queue holds one message, so two changes
 * in the same window have to become one.
 *
 * A reload is the widest answer and absorbs anything. Two updates union their
 * module lists rather than one replacing the other, which would drop an edit
 * and leave the page rendering code that no longer exists on disk. A stylesheet
 * and a module together cannot be expressed in one message, so they reload.
 */
export function mergePending(pending: HmrMessage | null, next: HmrMessage): HmrMessage {
  if (pending === null) return next;
  if (pending.kind === "reload" || next.kind === "reload") return { kind: "reload" };
  if (pending.kind === "update" && next.kind === "update") {
    return {
      kind: "update",
      modules: Array.from(new Set([...pending.modules, ...next.modules])),
      version: next.version,
      styles: Array.from(new Set([...pending.styles, ...next.styles])),
    };
  }
  if (pending.kind === next.kind) return next;
  return { kind: "reload" };
}

/**
 * The module dev answers for a browser module that does not compile: it throws the
 * compiler's message, marked so an update that meets it shows it rather than reloading.
 */
export function compileErrorModuleSource(message: string): string {
  return `throw new Error(${JSON.stringify(message)}, { cause: "fast-compile-error" });\n`;
}
