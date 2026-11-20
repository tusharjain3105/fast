// PRD-154 step 2: the workbench's HTML document and stylesheet. The page is light first,
// in the approved design's tokens (Geist, zinc ink, orange for the browser and reactive work,
// blue for the server and data), and carries Studio 2's stylesheet too, because Inspect shows
// Studio 2's Requests view as it is.

import { randomBytes } from "node:crypto";

import { BUILD_CSS } from "./build-styles";
import { ONBOARDING_CSS } from "./onboarding-styles";
import { SETTINGS_CSS } from "./settings-styles";
import { STUDIO_CSS } from "./shell-styles";
import { UI_PREFIX, WORKBENCH_IMPORT_MAP } from "./workbench-assets";

export interface WorkbenchPageOptions {
  appName: string;
  root: string;
  port: number;
  /** no-app shows onboarding from the first paint. */
  appState?: "no-app" | "no-routes" | "ready";
}

/** Studio 2's views read traces from here; Studio proxies it to the dev server's own Studio. */
export const WORKBENCH_TRACE_MOUNT = "/dev/__studio";

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function renderWorkbenchPage(options: WorkbenchPageOptions): {
  html: string;
  headers: Record<string, string>;
} {
  const nonce = randomBytes(16).toString("base64");
  const sockets = ["127.0.0.1", "localhost"].map((host) => `ws://${host}:${options.port}`);
  const csp = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'self'`,
    `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
    "style-src-attr 'unsafe-inline'",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    `connect-src 'self' ${sockets.join(" ")}`,
    // The app runs on the dev server's own port on loopback.
    "frame-src http://127.0.0.1:* http://localhost:*",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    // The build screen signs the app frame in as a dev user with a form posted into it.
    "form-action 'self' http://127.0.0.1:* http://localhost:*",
    "object-src 'none'",
  ].join("; ");
  const html = `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeAttr(options.appName)} · Fast Studio</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" />
  <style nonce="${nonce}">${STUDIO_CSS}${WORKBENCH_CSS}${ONBOARDING_CSS}${BUILD_CSS}${SETTINGS_CSS}</style>
  <script type="importmap" nonce="${nonce}">${JSON.stringify(WORKBENCH_IMPORT_MAP)}</script>
</head>
<body>
  <div id="studio-root" data-mount-path="${WORKBENCH_TRACE_MOUNT}" data-app-name="${escapeAttr(options.appName)}" data-app-root="${escapeAttr(options.root)}" data-app-state="${options.appState ?? "ready"}" data-routes-dir="routes"></div>
  <script type="module" nonce="${nonce}" src="${UI_PREFIX}workbench/app.tsx"></script>
</body>
</html>`;
  return {
    html,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": csp,
      "x-content-type-options": "nosniff",
      // The origin only, never a path or query. Not no-referrer: under it a browser sends
      // "Origin: null" with the form that signs the app frame in, so the dev server could not tell
      // Studio's sign-in from any other page's (PRD-154 step 4).
      "referrer-policy": "strict-origin",
    },
  };
}

export const WORKBENCH_CSS = `
:root {
  --wb-ink: #18181B; --wb-ink-2: #3F3F46; --wb-muted: #52525B; --wb-line: #E4E4E7;
  --wb-line-2: #D4D4D8; --wb-bg: #F4F4F5; --wb-panel: #FFFFFF; --wb-soft: #FAFAF9;
  --wb-srv: #1D4ED8; --wb-srv-ink: #1E3A8A; --wb-srv-soft: #EFF6FF;
  --wb-sig: #C2410C; --wb-sig-ink: #9A3412; --wb-sig-soft: #FFF7ED; --wb-sig-on-dark: #FDBA74;
  --wb-ok: #166534; --wb-ok-soft: #F0FDF4; --wb-warn: #92400E; --wb-warn-soft: #FEF3C7;
  --wb-err: #991B1B; --wb-err-soft: #FEF2F2;
}
html, body { background: var(--wb-bg); }
body { font-size: 14px; color: var(--wb-ink); }
.wb { min-height: 100vh; display: flex; flex-direction: column; font-family: Geist, ui-sans-serif, system-ui, sans-serif; }
.wb :focus-visible { outline: 2px solid var(--wb-srv); outline-offset: 2px; }
.wb code, .wb .mono { font-family: "Geist Mono", ui-monospace, Menlo, monospace; }
.wb button { font-family: inherit; }

/* top bar */
.wb-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); flex-wrap: wrap; }
.wb-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.wb-brand-name { font-weight: 600; font-size: 15px; overflow-wrap: anywhere; }
.wb-nav { display: flex; gap: 2px; font-size: 13px; flex-wrap: wrap; }
.wb-nav a { padding: 7px 12px; border-radius: 8px; color: var(--wb-muted); text-decoration: none; }
.wb-nav a:hover { color: var(--wb-ink); background: var(--wb-bg); }
.wb-nav a[aria-current="page"] { background: var(--wb-bg); color: var(--wb-ink); font-weight: 500; }
.wb-top-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wb-proof { font-size: 12px; padding: 5px 10px; border-radius: 999px; background: var(--wb-bg); color: var(--wb-ink-2); text-decoration: none; white-space: nowrap; }
.wb-proof[data-tone="ok"] { background: var(--wb-ok-soft); color: var(--wb-ok); }
.wb-proof[data-tone="warn"] { background: var(--wb-warn-soft); color: var(--wb-warn); }
.wb-proof:hover { text-decoration: underline; }
.wb-size { display: flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--wb-bg); }
.wb-size button { border: 0; background: transparent; padding: 5px 10px; min-height: 28px; border-radius: 7px; color: var(--wb-ink-2); font-size: 12px; cursor: pointer; }
.wb-size button[aria-pressed="true"] { background: var(--wb-ink); color: #FFFFFF; }
.wb-kbd { font-family: "Geist Mono", monospace; font-size: 11px; color: var(--wb-muted); }

/* banner */
.wb-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 16px; background: var(--wb-srv-soft); color: var(--wb-srv-ink); border-bottom: 1px solid var(--wb-line); font-size: 13.5px; }
.wb-banner p { margin: 0; flex: 1 1 320px; }

/* body */
.wb-body { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.wb-main { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; }
.wb[data-size="full"] .wb-main { display: none; }
.wb-area { flex: 1; display: flex; flex-direction: column; min-height: 0; }

/* buttons */
.wb-btn { font-size: 13px; padding: 8px 12px; min-height: 36px; border-radius: 8px; border: 1px solid var(--wb-line-2); background: var(--wb-panel); color: var(--wb-ink); cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
.wb-btn:hover { background: var(--wb-bg); }
.wb-btn[disabled] { opacity: 0.55; cursor: default; }
.wb-btn-primary { background: var(--wb-ink); color: #FFFFFF; border-color: var(--wb-ink); }
.wb-btn-primary:hover { background: #27272A; }
.wb-btn-danger { color: var(--wb-err); }
.wb-icon-btn { display: inline-flex; width: 36px; height: 36px; align-items: center; justify-content: center; color: var(--wb-muted); background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
.wb-icon-btn:hover { background: var(--wb-bg); color: var(--wb-ink); }

/* app area */
.wb-app { flex: 1; position: relative; padding: 16px; display: flex; flex-direction: column; min-height: 0; }
.wb-routebar { display: flex; justify-content: space-between; align-items: center; gap: 8px 12px; padding: 0 4px 10px; font-size: 12.5px; color: var(--wb-muted); flex-wrap: wrap; }
.wb-route { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 280px; }
.wb-route-host { font-family: "Geist Mono", monospace; color: var(--wb-muted); }
.wb-route input { font-family: "Geist Mono", monospace; font-size: 12.5px; color: var(--wb-ink); border: 1px solid transparent; background: transparent; border-radius: 6px; padding: 4px 6px; min-width: 0; flex: 1; }
.wb-route input:hover { border-color: var(--wb-line-2); background: var(--wb-panel); }
.wb-viewing strong { font-weight: 500; color: var(--wb-ink); }
.wb-cli-note { margin: 0 0 10px; padding: 8px 12px; border-radius: 10px; background: var(--wb-warn-soft); color: var(--wb-warn); font-size: 12.5px; }
.wb-frame { flex: 1; min-height: 480px; background: var(--wb-panel); border: 1px solid var(--wb-line); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
.wb-frame iframe { flex: 1; width: 100%; border: 0; background: #FFFFFF; }
.wb-frame-empty { margin: auto; max-width: 520px; padding: 32px 24px; text-align: center; display: flex; flex-direction: column; gap: 10px; align-items: center; color: var(--wb-muted); }
.wb-frame-empty strong { color: var(--wb-ink); font-size: 16px; font-weight: 600; }
.wb-frame-empty pre { text-align: left; max-width: 100%; overflow: auto; background: var(--wb-bg); padding: 10px 12px; border-radius: 8px; font-size: 12px; color: var(--wb-ink); }
/* Room below every area for the floating bar; claude.tsx measures it into --wb-bar-space. */
.wb[data-size="bar"] .wb-main { padding-bottom: var(--wb-bar-space, 104px); }

/* inspector card */
.wb-inspector { position: absolute; right: 32px; top: 60px; width: 300px; padding: 14px; border: 1px solid var(--wb-line); border-radius: 16px; background: var(--wb-panel); box-shadow: 0 12px 32px rgba(24,24,27,0.12); display: flex; flex-direction: column; gap: 10px; font-size: 13px; z-index: 5; }
.wb-inspector-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.wb-inspector-head h2 { margin: 0; font-size: 14px; font-weight: 600; font-family: "Geist Mono", monospace; overflow-wrap: anywhere; }
.wb-inspector .wb-where { font-family: "Geist Mono", monospace; font-size: 12px; color: var(--wb-muted); overflow-wrap: anywhere; }
.wb-inspector p { margin: 0; }
.wb-gap { font-size: 12px; color: var(--wb-muted); }
.wb-context-preview { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--wb-bg); font-family: "Geist Mono", monospace; font-size: 11.5px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--wb-ink); max-height: 120px; overflow: auto; }
.wb-sig { color: var(--wb-sig-ink); }
.wb-srv { color: var(--wb-srv); }

/* claude: floating bar */
.wb-bar { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); width: min(820px, calc(100% - 32px)); display: flex; flex-direction: column; gap: 8px; z-index: 20; }
.wb-bubble { align-self: flex-start; max-width: 85%; padding: 10px 14px; border-radius: 14px; background: var(--wb-ink); color: #F4F4F5; font-size: 13.5px; line-height: 1.5; box-shadow: 0 8px 24px rgba(24,24,27,0.2); display: flex; gap: 6px 12px; align-items: center; flex-wrap: wrap; }
.wb-bubble button { background: transparent; border: 0; padding: 4px 2px; color: var(--wb-sig-on-dark); text-decoration: underline; cursor: pointer; font-size: 13.5px; min-height: 28px; }
.wb-bubble :focus-visible, .wb-ask :focus-visible { outline-color: var(--wb-sig-on-dark); }
.wb-ask { display: flex; gap: 8px; align-items: center; padding: 8px 8px 8px 12px; border-radius: 16px; background: var(--wb-ink); box-shadow: 0 12px 32px rgba(24,24,27,0.25); }
.wb-ask input { flex: 1; min-width: 0; border: 0; background: transparent; font-family: inherit; font-size: 14.5px; padding: 8px 4px; color: #FAFAFA; }
.wb-ask input::placeholder { color: #A1A1AA; }
.wb-chip { font-size: 12px; padding: 4px 8px; border-radius: 6px; background: #3F3F46; color: var(--wb-sig-on-dark); white-space: nowrap; max-width: 40%; overflow: hidden; text-overflow: ellipsis; display: inline-flex; align-items: center; gap: 4px; border: 0; cursor: pointer; }
.wb-ask .wb-icon-btn { width: 40px; height: 40px; color: #D4D4D8; border-radius: 10px; }
.wb-ask .wb-icon-btn:hover { background: #27272A; color: #FFFFFF; }
.wb-send { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 10px; border: 0; background: #FAFAFA; color: var(--wb-ink); cursor: pointer; flex: none; }
.wb-send[disabled] { opacity: 0.5; cursor: default; }
.wb-send.stop { background: var(--wb-sig-on-dark); }
.wb-spin { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: wb-spin 0.8s linear infinite; vertical-align: -1px; }
@keyframes wb-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .wb-spin { animation: none; border-right-color: currentColor; opacity: 0.6; } }

/* claude: sidebar */
.wb-side { flex: 1 1 380px; max-width: 440px; min-width: 0; display: flex; flex-direction: column; border-left: 1px solid var(--wb-line); background: var(--wb-panel); max-height: calc(100vh - 53px); position: sticky; top: 0; }
.wb-side-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--wb-line); gap: 8px; }
.wb-side-head h2 { margin: 0; font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
.wb-side-head div { display: flex; gap: 4px; }
.wb-composer { padding: 12px; border-top: 1px solid var(--wb-line); display: flex; gap: 8px; align-items: flex-end; flex-direction: column; }
.wb-composer-row { display: flex; gap: 8px; align-items: flex-end; width: 100%; }
.wb-composer textarea { flex: 1; font-family: inherit; font-size: 14px; line-height: 1.5; padding: 10px 12px; border: 1px solid var(--wb-line-2); border-radius: 12px; resize: none; color: var(--wb-ink); min-width: 0; background: var(--wb-panel); }
.wb-composer .wb-send { width: 44px; height: 44px; border-radius: 12px; background: var(--wb-ink); color: #FFFFFF; }
.wb-composer .wb-send.stop { background: var(--wb-sig); }
.wb-composer .wb-context { align-self: flex-start; }

/* claude: thread */
.wb-thread { flex: 1; overflow: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; font-size: 14px; line-height: 1.55; min-height: 0; }
.wb-user { align-self: flex-end; max-width: 85%; padding: 10px 13px; border-radius: 14px 14px 4px 14px; background: var(--wb-bg); white-space: pre-wrap; overflow-wrap: anywhere; }
.wb-context { font-size: 12.5px; padding: 4px 8px; border-radius: 6px; background: var(--wb-sig-soft); color: var(--wb-sig-ink); align-self: flex-end; max-width: 85%; overflow-wrap: anywhere; }
.wb-say { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.wb-box { list-style: none; margin: 0; padding: 12px; border: 1px solid var(--wb-line); border-radius: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
.wb-box li { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.wb-box li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.wb-box-title { font-size: 12px; font-weight: 500; color: var(--wb-ink-2); text-transform: uppercase; letter-spacing: 0.06em; }
.wb-by { white-space: nowrap; font-size: 12.5px; }
.wb-by[data-by="fast"] { color: var(--wb-srv); }
.wb-by[data-by="claude"] { color: var(--wb-sig-ink); }
.wb-by[data-by="fast-edited"] { color: var(--wb-ink-2); }
.wb-by[data-by="fail"] { color: var(--wb-err); }
.wb-mark { display: inline-block; width: 1.2em; }
.wb-note { margin: 0; font-size: 12.5px; color: var(--wb-muted); }
.wb-error { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--wb-err-soft); color: var(--wb-err); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.wb-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.wb-working { font-size: 13px; color: var(--wb-muted); display: flex; align-items: center; gap: 8px; }

/* claude: empty and placeholders */
.wb-empty { padding: 20px; display: flex; flex-direction: column; gap: 10px; font-size: 14px; line-height: 1.55; }
.wb-empty h2 { margin: 0; font-size: 16px; font-weight: 600; }
.wb-empty p { margin: 0; color: var(--wb-ink-2); }
.wb-empty pre { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--wb-bg); font-size: 12.5px; overflow: auto; color: var(--wb-ink); }

/* claude: full screen */
.wb-full { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; width: 100%; }
.wb-threads { flex: 0 1 240px; border-right: 1px solid var(--wb-line); background: var(--wb-soft); padding: 14px 10px; display: flex; flex-direction: column; gap: 4px; font-size: 13.5px; min-width: 0; }
.wb-threads .wb-new { margin-bottom: 8px; justify-content: flex-start; min-height: 40px; border-radius: 10px; font-size: 13.5px; }
.wb-thread-link { text-align: left; padding: 9px 12px; border-radius: 8px; color: var(--wb-ink-2); background: transparent; border: 1px solid transparent; cursor: pointer; font-size: 13.5px; overflow-wrap: anywhere; }
.wb-thread-link:hover { background: var(--wb-panel); }
.wb-thread-link[aria-current="true"] { background: var(--wb-panel); border-color: var(--wb-line); color: var(--wb-ink); }
.wb-threads-note { margin-top: auto; padding: 10px 12px; font-size: 12px; color: var(--wb-muted); }
.wb-conv { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; background: var(--wb-panel); max-height: calc(100vh - 53px); }
.wb-conv .wb-thread { padding: 28px 24px; align-items: stretch; font-size: 15px; line-height: 1.6; }
.wb-conv .wb-thread > * { width: 100%; max-width: 760px; margin-left: auto; margin-right: auto; }
.wb-conv .wb-thread > .wb-user, .wb-conv .wb-thread > .wb-context { width: auto; margin-right: max(0px, calc((100% - 760px) / 2)); }
.wb-conv .wb-composer { border-top: 0; padding: 14px 24px 20px; align-items: center; }
.wb-conv .wb-composer-row { max-width: 760px; padding: 8px; border: 1px solid var(--wb-line-2); border-radius: 16px; box-shadow: 0 8px 24px rgba(24,24,27,0.06); }
.wb-conv .wb-composer textarea { border: 0; font-size: 15px; padding: 8px 10px; }
.wb-preview { flex: 1 1 280px; max-width: 320px; min-width: 0; border-left: 1px solid var(--wb-line); background: var(--wb-soft); padding: 14px; display: flex; flex-direction: column; gap: 12px; font-size: 13px; }
.wb-preview h2 { margin: 0; font-size: 13px; font-weight: 600; }
.wb-preview-card { display: block; text-align: left; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); padding: 10px; cursor: pointer; font: inherit; color: inherit; width: 100%; }
.wb-preview-card span { display: block; }
.wb-preview-shot { height: 120px; border-radius: 8px; background: var(--wb-line); }

/* areas */
.wb-soon { padding: 32px 24px; display: flex; flex-direction: column; gap: 12px; max-width: none; }
.wb-soon h1 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
.wb-soon p { margin: 0; color: var(--wb-ink-2); line-height: 1.55; }
.wb-soon ul { margin: 0; padding-left: 20px; color: var(--wb-ink-2); line-height: 1.7; }
.wb-history { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); }
.wb-history li { display: flex; gap: 12px; justify-content: space-between; padding: 10px 14px; border-top: 1px solid var(--wb-line); font-size: 13px; flex-wrap: wrap; }
.wb-history li:first-child { border-top: 0; }
.wb-inspect-actions { display: flex; gap: 8px; align-items: center; padding: 10px 20px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); flex-wrap: wrap; font-size: 13px; color: var(--wb-muted); }

/* live view (PRD-85): tree, frame, inspecting, and the last 10 seconds */
.wb-live { flex: 1; min-height: 0; display: grid; gap: 12px; grid-template-columns: minmax(180px, 240px) minmax(0, 1fr) minmax(240px, 300px); grid-template-rows: minmax(480px, 1fr) auto; grid-template-areas: "tree frame inspect" "strip strip strip"; }
.wb-live > .wb-frame { grid-area: frame; min-height: 0; }
.wb-live-tree { grid-area: tree; }
.wb-live-inspect { grid-area: inspect; }
.wb-live-strip { grid-area: strip; }
.wb-live-tree, .wb-live-inspect, .wb-live-strip { min-width: 0; background: var(--wb-panel); border: 1px solid var(--wb-line); border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; color: var(--wb-ink); }
.wb-live-tree, .wb-live-inspect { overflow: auto; max-height: calc(100vh - 160px); }
.wb-live-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; min-width: 0; }
.wb-live-head h2 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--wb-ink-2); }
.wb-live-head .mono { font-size: 12px; color: var(--wb-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-live-eyebrow { font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--wb-ink-2); }
.wb-live-empty { color: var(--wb-muted); font-size: 13px; }
.wb-live-empty h2 { margin: 0 0 6px; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--wb-ink-2); }
.wb-live-empty p { margin: 0; }
.wb-live-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.wb-live-row { width: 100%; display: flex; flex-direction: column; justify-content: center; gap: 1px; align-items: stretch; min-height: 36px; padding: 4px 8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--wb-ink); font-size: 13px; text-align: left; cursor: pointer; }
.wb-live-row:hover { background: var(--wb-bg); }
.wb-live-row[aria-selected="true"] { background: var(--wb-sig-soft); border-color: var(--wb-sig); color: var(--wb-sig-ink); }
.wb-live-row[data-kind="layout"] .wb-live-name, .wb-live-row[data-kind="page"] .wb-live-name { font-family: "Geist Mono", ui-monospace, monospace; font-size: 12px; color: var(--wb-srv-ink); }
.wb-live-row[data-boundary="hydrated"] .wb-live-name::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--wb-sig); margin-right: 6px; vertical-align: 1px; }
.wb-live-row[data-boundary="server"] .wb-live-name::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; border: 1px dashed var(--wb-srv); margin-right: 6px; vertical-align: 1px; box-sizing: border-box; }
.wb-live-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.wb-live-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--wb-muted); font-family: "Geist Mono", ui-monospace, monospace; }
.wb-live-row[aria-selected="true"] .wb-live-meta { color: var(--wb-sig-ink); }
.wb-live-card { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.wb-live-card .wb-icon-btn { font-size: 18px; width: 32px; height: 32px; }
.wb-live-title { margin: 0; font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
.wb-live-src { margin: 2px 0 0; font-size: 12px; color: var(--wb-srv-ink); overflow-wrap: anywhere; }
.wb-live-summary { margin: 0; color: var(--wb-ink-2); line-height: 1.45; }
.wb-live-small { margin: 0; font-size: 12px; color: var(--wb-muted); overflow-wrap: anywhere; }
.wb-live-details { display: flex; flex-direction: column; gap: 12px; }
.wb-live-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.wb-live-section h3 { margin: 0; font-size: 11.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--wb-muted); }
.wb-live-signals { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: fixed; }
.wb-live-signals th { text-align: left; font-weight: 500; color: var(--wb-muted); padding: 3px 4px; border-bottom: 1px solid var(--wb-line); }
.wb-live-signals td { padding: 4px; border-bottom: 1px solid var(--wb-line); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-live-signals td:nth-child(2) { color: var(--wb-sig-ink); }
.wb-live-path { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.wb-live-path li { display: flex; gap: 8px; align-items: baseline; padding: 4px 8px; border-radius: 6px; font-size: 12px; min-width: 0; }
.wb-live-path li .mono { overflow-wrap: anywhere; min-width: 0; }
.wb-live-path li[data-side="server"] { background: var(--wb-srv-soft); color: var(--wb-srv-ink); }
.wb-live-path li[data-side="browser"] { background: var(--wb-sig-soft); color: var(--wb-sig-ink); }
.wb-live-side { flex: none; width: 52px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 600; }
.wb-live-facts { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; font-size: 12.5px; }
.wb-live-facts dt { color: var(--wb-muted); }
.wb-live-facts dd { margin: 0; overflow-wrap: anywhere; }
.wb-live-modes { display: flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--wb-panel); border: 1px solid var(--wb-line); }
.wb-live-modes button { border: 0; background: transparent; padding: 5px 10px; min-height: 30px; border-radius: 7px; color: var(--wb-ink-2); font-size: 12.5px; cursor: pointer; }
.wb-live-modes button[aria-pressed="true"] { background: var(--wb-sig); color: #FFFFFF; }
.wb-live-legend { margin: 0 4px 8px; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 12px; color: var(--wb-muted); }
.wb-live-key { display: inline-block; width: 18px; height: 10px; border-radius: 3px; margin-left: 6px; }
.wb-live-key:first-child { margin-left: 0; }
.wb-live-key[data-boundary="server"] { border: 2px dashed var(--wb-srv); }
.wb-live-key[data-boundary="hydrated"] { border: 2px solid var(--wb-sig); }
.wb-tabs-chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 5px 10px; border-radius: 999px; background: var(--wb-bg); color: var(--wb-ink-2); text-decoration: none; white-space: nowrap; }
.wb-live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--wb-line-2); }
.wb-live-dot[data-on="true"] { background: #16A34A; }
.wb-live-lanes-wrap { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.wb-live-lanes { display: grid; grid-template-columns: 56px minmax(0, 1fr); }
.wb-live-lane-names { display: flex; flex-direction: column; }
.wb-live-lane-names span { height: 26px; line-height: 26px; font-size: 11px; color: var(--wb-muted); font-family: "Geist Mono", ui-monospace, monospace; }
.wb-live-track { position: relative; height: calc(var(--lanes) * 26px); border-left: 1px solid var(--wb-line); }
.wb-live-lane { height: 26px; border-bottom: 1px dashed var(--wb-line); box-sizing: border-box; }
.wb-live-lane:last-of-type { border-bottom: 0; }
.wb-live-links { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.wb-live-links path { stroke: var(--wb-line-2); stroke-width: 1.5; fill: none; vector-effect: non-scaling-stroke; }
.wb-live-event { position: absolute; height: 18px; min-width: 18px; margin-left: -9px; padding: 0; border-radius: 9px; border: 2px solid var(--wb-panel); cursor: pointer; box-sizing: border-box; }
.wb-live-event[data-span="bar"] { margin-left: 0; border-radius: 4px; }
.wb-live-event[data-lane="input"], .wb-live-event[data-lane="signals"], .wb-live-event[data-lane="dom"] { background: var(--wb-sig); }
.wb-live-event[data-lane="server"], .wb-live-event[data-lane="db"] { background: var(--wb-srv); }
.wb-live-event[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--wb-ink); }
.wb-live-action { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--wb-bg); font-size: 12.5px; }
.wb-live-action .mono { overflow-wrap: anywhere; min-width: 0; }
.wb-app .wb-routebar { row-gap: 8px; }
@media (max-width: 1100px) {
  .wb-live { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: minmax(480px, auto) auto auto; grid-template-areas: "frame frame" "tree inspect" "strip strip"; }
  .wb-live-tree, .wb-live-inspect { max-height: 420px; }
}
@media (max-width: 640px) {
  .wb-live { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto; grid-template-areas: "frame" "inspect" "tree" "strip"; }
  .wb-live > .wb-frame { min-height: 420px; }
  .wb-live-lanes { grid-template-columns: 48px minmax(0, 1fr); }
}
:root[data-theme="dark"] {
  --wb-ink: #F4F4F5; --wb-ink-2: #D4D4D8; --wb-muted: #A1A1AA; --wb-line: #2E2E33;
  --wb-line-2: #3F3F46; --wb-bg: #111113; --wb-panel: #1A1A1D; --wb-soft: #161618;
  --wb-srv: #60A5FA; --wb-srv-ink: #93C5FD; --wb-srv-soft: #172340;
  --wb-sig: #F97316; --wb-sig-ink: #FDBA74; --wb-sig-soft: #3A1E0C;
  --wb-ok: #4ADE80; --wb-ok-soft: #10291A; --wb-warn: #FCD34D; --wb-warn-soft: #33270B;
  --wb-err: #FCA5A5; --wb-err-soft: #3A1414;
}
:root[data-theme="dark"] body { color-scheme: dark; }
/* Surfaces drawn in ink on light: kept dark, not flipped to the light ink. */
:root[data-theme="dark"] .wb-bubble, :root[data-theme="dark"] .wb-ask { background: #27272A; }
:root[data-theme="dark"] .wb-size button[aria-pressed="true"], :root[data-theme="dark"] .wb-btn-primary { background: #F4F4F5; color: #18181B; border-color: #F4F4F5; }
:root[data-theme="dark"] .wb-composer .wb-send { background: #F4F4F5; color: #18181B; }

@media (max-width: 900px) {
  .wb-side { max-width: none; flex-basis: 100%; border-left: 0; border-top: 1px solid var(--wb-line); position: static; max-height: none; min-height: 60vh; }
  .wb-preview { max-width: none; flex-basis: 100%; border-left: 0; border-top: 1px solid var(--wb-line); }
  .wb-threads { flex-basis: 100%; border-right: 0; border-bottom: 1px solid var(--wb-line); }
  .wb-threads-note { margin-top: 4px; }
  .wb-conv { max-height: none; min-height: 60vh; }
}
@media (max-width: 640px) {
  .wb-top { padding: 8px 12px; }
  .wb-app { padding: 12px; }
  .wb-inspector { left: 12px; right: 12px; width: auto; top: 52px; }
  .wb-frame { min-height: 420px; }
  .wb-conv .wb-thread { padding: 20px 16px; }
  .wb-conv .wb-composer { padding: 12px 16px 16px; }
}
`;
