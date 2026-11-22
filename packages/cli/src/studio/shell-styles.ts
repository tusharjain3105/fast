// Studio 2's stylesheet (PRD-81 task 2). Tokens and measurements are the design
// canvas's ("Fast Studio 2"): warm light ground, Geist and Geist Mono, orange for
// the browser and reactive work, blue for the server and its data.
//
// Light by default. Dark follows the OS until the toggle picks one, and the
// choice lands on <html data-theme> before first paint (see renderShell).

export const STUDIO_CSS = `
:root {
  color-scheme: light;
  --bg: #F4F4F0; --panel: #FFFFFF; --sunk: #EDEDE8; --ink: #15161A; --muted: #5B5D65;
  --line: #E0E0DA;
  --sig: #E8590C; --sig-soft: #FDEBDD; --sig-ink: #9E3B08;
  --srv: #2F5BEA; --srv-soft: #E4EAFD; --srv-ink: #1F3FB0;
  --ok: #1E7F4F; --ok-soft: #DFF2E8;
  --err: #B42318; --err-soft: #FDE7E4;
  --warn-soft: #FDF1D6; --warn-ink: #7A4E00;
  --link: #1F3FB0;
  --shadow-pop: 0 2px 4px rgba(0,0,0,0.06), 0 24px 48px rgba(0,0,0,0.16);
}
${darkTokens(':root[data-theme="dark"]')}
@media (prefers-color-scheme: dark) {
  ${darkTokens(':root:not([data-theme="light"])')}
}

* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); }
body {
  color: var(--ink);
  font-family: Geist, ui-sans-serif, system-ui, -apple-system, sans-serif;
  font-size: 13px; line-height: 1.4;
  -webkit-font-smoothing: antialiased;
}
a { color: var(--link); }
a:hover { color: var(--ink); }
button { font: inherit; color: inherit; }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, a:focus-visible {
  outline: 2px solid var(--srv); outline-offset: 2px;
}
.mono { font-family: "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace; }
.muted { color: var(--muted); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* ---------------------------------------------------------------- shell */
.studio { min-height: 100vh; display: flex; flex-direction: column; }
.topbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 16px;
  padding: 10px 20px; border-bottom: 1px solid var(--line); background: var(--panel);
}
.brand { display: flex; align-items: center; gap: 10px; }
.brand-name { font-weight: 700; font-size: 15px; letter-spacing: -0.01em; }
.app-where { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); }
.app-where .here { color: var(--ink); }
.views { display: flex; gap: 4px; flex-wrap: wrap; }
.views a {
  padding: 8px 12px; border-radius: 8px; color: var(--muted); text-decoration: none;
}
.views a:hover { color: var(--ink); background: var(--sunk); }
.views a[aria-current="page"] { background: var(--sunk); color: var(--ink); font-weight: 600; }
.topbar-fill { flex: 1; }
.status { display: flex; align-items: center; gap: 14px; font-size: 12px; color: var(--muted); }
.status span { display: flex; align-items: center; gap: 6px; }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
.dot.ok { background: var(--ok); }
.dot.srv { background: var(--srv); }
.dot.sig { background: var(--sig); }
.dot.off { background: var(--muted); }
.icon-btn {
  width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--muted);
  cursor: pointer;
}
.icon-btn:hover { color: var(--ink); }

.layout { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.rail {
  flex: 0 0 280px; max-width: 280px; background: var(--panel); border-right: 1px solid var(--line);
  padding: 16px 12px; display: flex; flex-direction: column; gap: 4px; min-width: 0;
}
.content { flex: 999 1 560px; min-width: 0; padding: 20px 24px; display: flex; flex-direction: column; gap: 18px; }
.aside {
  flex: 1 1 320px; max-width: 380px; background: var(--panel); border-left: 1px solid var(--line);
  padding: 18px; display: flex; flex-direction: column; gap: 18px; min-width: 0;
}
@media (max-width: 900px) {
  .rail, .aside { max-width: none; flex-basis: 100%; border: 0; border-bottom: 1px solid var(--line); }
  .aside { border-top: 1px solid var(--line); }
  .content { padding: 16px; }
  .topbar { padding: 10px 16px; gap: 10px; }
}

/* ---------------------------------------------------------------- type */
.eyebrow {
  font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted);
}
.rail > .eyebrow { padding: 0 6px 8px; }
.title { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; margin: 0; }
.title.mono { font-weight: 500; letter-spacing: 0; }
.subtitle { color: var(--muted); margin: 0; overflow-wrap: anywhere; }
.head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px; }
.head-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.section { display: flex; flex-direction: column; gap: 8px; }
.prose { margin: 0; line-height: 1.5; color: var(--muted); }

/* ---------------------------------------------------------------- controls */
.btn {
  min-height: 40px; padding: 0 14px; border: 1px solid var(--line); border-radius: 10px;
  background: var(--panel); color: var(--ink); cursor: pointer; white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none;
}
.btn:hover { background: var(--sunk); color: var(--ink); }
.btn[disabled] { opacity: 0.5; cursor: default; }
.btn-primary { border: 0; background: var(--ink); color: var(--panel); font-weight: 600; }
.btn-primary:hover { background: var(--ink); color: var(--panel); opacity: 0.88; }
.btn-accent { border: 0; background: var(--sig); color: #FFFFFF; font-weight: 600; }
.btn-accent:hover { background: var(--sig); color: #FFFFFF; opacity: 0.9; }
.btn-tall { min-height: 44px; border-radius: 12px; }
.btn kbd { font-family: "Geist Mono", monospace; font-weight: 400; font-size: 11px; opacity: 0.7; }
.seg {
  display: flex; gap: 4px; padding: 3px; border: 1px solid var(--line); border-radius: 10px;
  background: var(--panel); flex-wrap: wrap;
}
.seg button {
  min-height: 32px; padding: 0 10px; border: 0; border-radius: 7px; background: transparent;
  color: var(--muted); cursor: pointer;
}
.seg button[aria-pressed="true"], .seg button[aria-selected="true"] {
  background: var(--sunk); color: var(--ink); font-weight: 600;
}
.seg.compact { gap: 2px; flex-wrap: nowrap; margin-bottom: 8px; }
.seg.compact button { flex: 1; min-height: 30px; padding: 0 6px; font-size: 12px; }
.tabs { display: flex; gap: 2px; flex-wrap: wrap; }
.tabs button {
  min-height: 34px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent;
  color: var(--muted); cursor: pointer;
}
.tabs button[aria-selected="true"] { background: var(--sunk); color: var(--ink); font-weight: 600; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { display: flex; gap: 8px; align-items: baseline; }
.field-label .name { font-family: "Geist Mono", monospace; font-size: 12px; }
.field-label .hint { font-size: 11px; color: var(--muted); }
.input, .textarea, .select {
  min-height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: 9px;
  background: var(--bg); color: var(--ink); font: inherit; font-size: 14px; width: 100%;
}
.textarea {
  padding: 10px 12px; min-height: 96px; resize: vertical; line-height: 1.6;
  font-family: "Geist Mono", monospace; font-size: 12px;
}
.search {
  display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 10px;
  border: 1px solid var(--line); border-radius: 10px; background: var(--bg); margin-bottom: 6px;
}
.search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink); font: inherit; outline: none; }

/* ---------------------------------------------------------------- chips */
.chip {
  padding: 2px 7px; border-radius: 6px; font-family: "Geist Mono", monospace; font-size: 11px;
  background: var(--sunk); color: var(--ink); white-space: nowrap;
}
.pill { padding: 4px 10px; border-radius: 99px; font-size: 12px; background: var(--sunk); color: var(--ink); white-space: nowrap; text-decoration: none; }
.pill-sm { padding: 1px 8px; border-radius: 99px; font-size: 12px; white-space: nowrap; }
.tone-sig { background: var(--sig-soft); color: var(--sig-ink); }
.tone-srv { background: var(--srv-soft); color: var(--srv-ink); }
.tone-ok { background: var(--ok-soft); color: var(--ok); }
.tone-err { background: var(--err-soft); color: var(--err); }
.tone-warn { background: var(--warn-soft); color: var(--warn-ink); }
.tone-plain { background: var(--sunk); color: var(--ink); }
.ink-ok { color: var(--ok); }
.ink-err { color: var(--err); }
.ink-warn { color: var(--sig-ink); }
.ink-srv { color: var(--srv-ink); }
.ink-sig { color: var(--sig-ink); }

/* ---------------------------------------------------------------- cards */
.card { border: 1px solid var(--line); border-radius: 14px; background: var(--panel); min-width: 0; }
.card-head {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;
  padding: 10px 14px; border-bottom: 1px solid var(--line);
}
.card-head .label { font-weight: 600; }
.card-body { padding: 14px; display: flex; flex-direction: column; gap: 12px; }
.stat { padding: 10px; border-radius: 10px; background: var(--sunk); min-width: 0; }
.stat .k { font-size: 11px; color: var(--muted); }
.stat .v { font-family: "Geist Mono", monospace; font-size: 15px; margin-top: 2px; overflow-wrap: anywhere; }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.kv { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 6px 10px; font-size: 12px; }
.kv > :nth-child(odd) { color: var(--muted); }
.kv > :nth-child(even) { font-family: "Geist Mono", monospace; overflow-wrap: anywhere; }
.line-item {
  display: flex; justify-content: space-between; gap: 10px; padding: 8px 10px;
  border: 1px solid var(--line); border-radius: 8px; font-family: "Geist Mono", monospace; font-size: 12px;
}
.line-item > :first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.line-item > :last-child { color: var(--muted); flex: none; }
.callout { display: flex; gap: 12px; padding: 14px 16px; border-radius: 12px; line-height: 1.5; }
.callout.err { border: 1px solid var(--err); background: var(--err-soft); color: var(--err); }
.callout.sig { border: 1px solid var(--sig); background: var(--sig-soft); color: var(--sig-ink); flex-direction: column; gap: 10px; }
.callout.ok { background: var(--ok-soft); color: var(--ok); align-items: center; gap: 10px; }
.callout .callout-title { font-weight: 600; }
.code {
  margin: 0; padding: 10px; border-radius: 8px; background: var(--panel); color: var(--ink);
  font-family: "Geist Mono", monospace; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere;
}
.code.sunk { background: var(--sunk); padding: 12px; border-radius: 10px; line-height: 1.7; }
/* Request and response, in full (PRD-83) */
.exchange { align-items: stretch; }
.exchange > .exchange-card { flex: 1 1 380px; }
.exchange-pre { position: relative; }
.exchange-pre .response-pre { padding-right: 64px; }
.copy-btn { position: absolute; top: 10px; right: 12px; display: inline-flex; align-items: center; gap: 4px; text-decoration: none; color: var(--muted); }
.copy-btn:hover { color: var(--ink); }
.exchange-kv { display: grid; grid-template-columns: minmax(96px, 32%) minmax(0, 1fr); gap: 6px 14px; padding: 12px 14px; font-family: "Geist Mono", monospace; font-size: 12px; line-height: 1.5; max-height: 420px; overflow: auto; }
.exchange-kv .k { color: var(--muted); overflow-wrap: anywhere; }
.exchange-kv .v { overflow-wrap: anywhere; }
.exchange-note { margin: 0; padding: 8px 14px; font-size: 12px; background: var(--warn-soft); color: var(--warn-ink); }
.exchange-empty { padding: 14px; }
.code.diff { padding: 8px 0; line-height: 1.7; }
/* Wrapped under its own text, so a long line never hides past the panel's edge. */
.code.diff > span { display: block; padding: 0 10px 0 26px; text-indent: -16px; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.7em; }
.diff-add { background: var(--ok-soft); color: var(--ok); }
.diff-context { color: var(--muted); }
.empty {
  padding: 28px 16px; text-align: center; color: var(--muted); line-height: 1.6;
  border: 1px dashed var(--line); border-radius: 14px;
}
.empty strong { color: var(--ink); font-weight: 600; display: block; margin-bottom: 4px; }
.scroll-x { overflow-x: auto; }

/* ---------------------------------------------------------------- lists */
.list-item {
  display: grid; align-items: center; gap: 8px; min-height: 44px; padding: 0 10px;
  border: 1px solid transparent; border-radius: 10px; background: transparent; color: var(--ink);
  text-align: left; cursor: pointer; font-family: "Geist Mono", monospace; font-size: 12px; width: 100%;
}
.list-item:hover { background: var(--sunk); }
.list-item[aria-pressed="true"], .list-item[aria-current="true"] { background: var(--srv-soft); border-color: var(--srv); }
.list-item.sig[aria-pressed="true"] { background: var(--sig-soft); border-color: var(--sig); }
.list-item .trunc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.list-item .meta { color: var(--muted); font-size: 11px; }
.req-item { grid-template-columns: 44px minmax(0, 1fr) auto; }
.group { display: flex; flex-direction: column; gap: 2px; margin-top: 10px; }
.group > .eyebrow { padding: 0 6px 4px; }
.ep-item { display: flex; min-height: 36px; padding: 0 8px; border-radius: 8px; }
.ep-item .verb { min-width: 38px; font-size: 11px; font-weight: 500; }
.ep-item[disabled] { cursor: default; opacity: 0.6; }
.rail-note { padding: 0 6px; font-size: 12px; color: var(--muted); }
.rail-list { display: flex; flex-direction: column; gap: 4px; min-height: 0; }
@media (max-width: 900px) {
  .rail-list { max-height: 264px; overflow-y: auto; }
}

/* ---------------------------------------------------------------- waterfall */
.wf-axis, .wf-row { display: grid; grid-template-columns: 220px minmax(0, 1fr); }
.wf-axis { border-bottom: 1px solid var(--line); font-family: "Geist Mono", monospace; font-size: 10px; color: var(--muted); }
.wf-axis > span { padding: 8px 14px; }
.wf-axis .ticks { display: flex; justify-content: space-between; padding: 8px 14px; }
.wf-band { padding: 6px 14px; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.wf-row { align-items: center; min-height: 34px; border-bottom: 1px solid var(--line); }
.wf-row:last-child { border-bottom: 0; }
.wf-name { padding-right: 14px; font-family: "Geist Mono", monospace; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-track { position: relative; height: 34px; margin: 0 14px; }
.wf-bar { position: absolute; top: 11px; height: 12px; border-radius: 3px; min-width: 2px; }
.wf-note { position: absolute; top: 9px; font-family: "Geist Mono", monospace; font-size: 11px; color: var(--muted); white-space: nowrap; }
.wf-boundary { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-top: 1px solid var(--line); font-size: 12px; }
@media (max-width: 900px) {
  .wf-axis, .wf-row { grid-template-columns: 120px minmax(0, 1fr); }
  .wf-axis .ticks > :nth-child(2), .wf-axis .ticks > :nth-child(4) { display: none; }
  .wf-track { margin: 0 10px; }
  .views { flex-wrap: nowrap; overflow-x: auto; max-width: 100%; scrollbar-width: none; }
  .views a { white-space: nowrap; }
}
.fill-srv { background: var(--srv); }
.fill-srv-deep { background: var(--srv-ink); }
.fill-sig { background: var(--sig); }
.fill-sig-deep { background: var(--sig-ink); }
.fill-ok { background: var(--ok); }
.fill-err { background: var(--err); }
.fill-muted { background: var(--muted); }

/* ---------------------------------------------------------------- speed */
.stats-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.stat-card { display: flex; flex-direction: column; gap: 6px; padding: 14px; }
.stat-card .k { font-size: 12px; color: var(--muted); }
.stat-card .v { font-family: "Geist Mono", monospace; font-size: 26px; font-weight: 500; letter-spacing: -0.02em; overflow-wrap: anywhere; }
.stat-card .foot { font-size: 12px; color: var(--muted); }
.modes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); overflow: hidden; }
.mode { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-right: 1px solid var(--line); }
.mode:last-child { border-right: 0; }
.mode .desc { font-size: 12px; line-height: 1.45; }
.mode .when { font-size: 11px; color: var(--muted); }
.split { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--sunk); }
.split.tall { height: 14px; border-radius: 4px; }
.split > span { display: block; height: 100%; }
.table-row {
  display: grid; grid-template-columns: minmax(140px, 1.4fr) 190px repeat(4, minmax(64px, 1fr)) 150px;
  gap: 10px; align-items: center; min-height: 48px; padding: 0 14px; border: 0;
  border-bottom: 1px solid var(--line); background: transparent; color: var(--ink); text-align: left;
  font-family: "Geist Mono", monospace; font-size: 12px; width: 100%; cursor: pointer;
}
.table-row:last-child { border-bottom: 0; }
.table-row:hover { background: var(--bg); }
.table-row[aria-pressed="true"] { background: var(--sig-soft); }
.table-row.th {
  min-height: 0; padding: 10px 14px; cursor: default; font-family: Geist, sans-serif;
  font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted);
}
.table-row.th:hover { background: transparent; }
.table-min { min-width: 820px; }
.legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; }
.legend span { display: flex; align-items: center; gap: 6px; }
.swatch { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.reason { display: flex; gap: 10px; padding: 9px 11px; border: 1px solid var(--line); border-radius: 10px; font-size: 12px; line-height: 1.45; }
.reason .where { font-family: "Geist Mono", monospace; color: var(--muted); white-space: nowrap; }
@media (max-width: 900px) {
  .stats-4, .modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mode:nth-child(2) { border-right: 0; }
  .mode:nth-child(-n+2) { border-bottom: 1px solid var(--line); }
}

/* ---------------------------------------------------------------- playground */
.call-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.call-target {
  flex: 1 1 360px; display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 12px;
  border: 1px solid var(--line); border-radius: 12px; background: var(--panel);
  font-family: "Geist Mono", monospace; font-size: 13px; min-width: 0;
}
.call-target .sig { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pg-cards { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-start; }
.pg-cards > .input-card { flex: 1 1 340px; }
.pg-cards > .response-card { flex: 1.4 1 420px; }
.response-pre { margin: 0; padding: 14px; font-family: "Geist Mono", monospace; font-size: 12px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 420px; overflow: auto; }
.mini-wf { display: grid; grid-template-columns: 170px minmax(0, 1fr) 56px; gap: 10px; align-items: center; min-height: 28px; font-family: "Geist Mono", monospace; font-size: 12px; }
.mini-wf .track { position: relative; height: 10px; border-radius: 3px; background: var(--sunk); }
.mini-wf .track > span { position: absolute; top: 0; height: 10px; border-radius: 3px; min-width: 2px; }
.call-as { position: relative; }
.seg-label { padding: 0 8px; font-size: 12px; color: var(--muted); align-self: center; }
.popover { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: min(360px, calc(100vw - 32px)); box-shadow: var(--shadow-pop); }
.link-btn { border: 0; background: transparent; padding: 0; color: var(--link); cursor: pointer; text-decoration: underline; font-size: 12px; }
.edge-cases { display: flex; flex-wrap: wrap; gap: 6px; }
.edge {
  min-height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 99px;
  background: var(--panel); color: var(--ink); cursor: pointer; font-family: "Geist Mono", monospace; font-size: 11px;
}
.edge:hover { background: var(--sunk); }
.edge[aria-pressed="true"] { background: var(--warn-soft); color: var(--warn-ink); border-color: var(--warn-ink); }
.dry-run { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; cursor: pointer; }
.dry-run input { width: 18px; height: 18px; accent-color: var(--ok); flex: none; }
.dry-run.on { background: var(--ok-soft); color: var(--ok); }
.dry-run.off { background: var(--sunk); color: var(--muted); }
.effect { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; }
.effect-sql { flex: 1; min-width: 0; font-family: "Geist Mono", monospace; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.history-row {
  display: grid; grid-template-columns: 56px 52px minmax(0, 1fr) minmax(0, 140px) 64px; gap: 10px; align-items: center;
  min-height: 38px; padding: 0 14px; border: 0; border-bottom: 1px solid var(--line); width: 100%;
  background: transparent; color: var(--ink); text-align: left; cursor: pointer;
  font-family: "Geist Mono", monospace; font-size: 12px;
}
.history-row:last-child { border-bottom: 0; }
.history-row:hover { background: var(--bg); }
.history-row > :last-child { text-align: right; color: var(--muted); }

/* ---------------------------------------------------------------- signals + database */
.legend-chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12px; }
.graph-wrap { overflow: auto; border: 1px solid var(--line); border-radius: 14px; background-color: var(--sunk);
  background-image: radial-gradient(var(--line) 1px, transparent 1px); background-size: 16px 16px; max-height: calc(100vh - 220px); }
.graph-wrap canvas { display: block; cursor: pointer; }
.db-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; align-items: start; }
.db-col { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 6px 14px; font-size: 12px; border-bottom: 1px solid var(--line); }
.db-col:last-child { border-bottom: 0; }
.db-col .name { font-family: "Geist Mono", monospace; flex: 1; }
.db-col .chip { white-space: normal; overflow-wrap: anywhere; min-width: 0; max-width: 100%; }
.db-col .mono { overflow-wrap: anywhere; min-width: 0; }
.check { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.check input { width: 18px; height: 18px; accent-color: var(--sig); }
.toast { font-size: 12px; color: var(--muted); }

/* ---------------------------------------------------------------- flows (PRD-151) */
.fg-wrap { max-height: none; }
.fg { display: block; font-family: "Geist Mono", ui-monospace, monospace; }
.fg-state { cursor: pointer; }
.fg-state > rect:first-child { fill: var(--panel); stroke: var(--line); stroke-width: 1.5; }
.fg-state:hover > rect:first-child { stroke: var(--muted); }
.fg-state.final > rect:first-child { stroke: var(--ink); }
.fg-state.built-in > rect:first-child { fill: var(--sunk); stroke: var(--muted); stroke-dasharray: 5 4; }
.fg-state.selected > rect:first-child { fill: var(--srv-soft); stroke: var(--srv); stroke-width: 2; }
.fg-state:focus { outline: none; }
.fg-state:focus-visible > rect:first-child { stroke: var(--srv); stroke-width: 2.5; }
.fg-inner { fill: none; stroke: var(--line); stroke-width: 1; }
.fg-state.final .fg-inner { stroke: var(--ink); opacity: 0.35; }
.fg-name { fill: var(--ink); font-size: 13px; font-weight: 500; }
.fg-state.built-in .fg-name { fill: var(--muted); }
.fg-line { fill: var(--muted); font-size: 11px; }
.fg-count { fill: var(--sunk); }
.fg-count.live { fill: var(--srv); }
.fg-count-text { font-size: 11px; text-anchor: middle; fill: var(--muted); }
.fg-count.live + .fg-count-text { fill: #FFFFFF; font-weight: 600; }
.fg-start { fill: var(--ink); }
.fg-arc { fill: none; stroke: var(--muted); stroke-width: 1.5; }
.fg-arc.timer { stroke: var(--sig); stroke-dasharray: 5 4; }
.fg-arrowhead { fill: var(--muted); }
.fg-label { fill: var(--ink); font-size: 11px; text-anchor: middle; paint-order: stroke; stroke: var(--sunk); stroke-width: 5px; stroke-linejoin: round; }
.fg-label.timer { fill: var(--sig-ink); }
.fg-swatch-event { background: var(--muted); }
.fg-swatch-timer { background: var(--sig); }
.flow-item { grid-template-columns: minmax(0, 1fr) auto; }
.run-item { grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto auto; row-gap: 2px; padding: 8px 10px; }
.run-item .meta { grid-column: 1 / -1; }
.rail .section { margin-top: 18px; }
.tl-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.tl-title .label { overflow-wrap: anywhere; }
.tl-key { font-size: 12px; overflow-wrap: anywhere; }
.tl-actions { border-bottom: 1px solid var(--line); }
.advance { flex: 0 0 88px; }
.advance .input, .send-input .input { min-height: 40px; font-size: 13px; }
.send-input { flex: 1 1 220px; min-width: 0; }
.field-inline .select { min-width: 120px; }
.tl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.tl-row { display: grid; grid-template-columns: 72px 14px minmax(0, 1fr); gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); align-items: start; }
.tl-row:last-child { border-bottom: 0; }
.tl-time { font-size: 11px; color: var(--muted); padding-top: 2px; }
.tl-dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 4px; background: var(--srv); }
.tl-dot.refused { background: var(--muted); }
.tl-dot.fx { border-radius: 3px; background: var(--sig); }
.tl-dot.fx.done { background: var(--ok); }
.tl-dot.fx.failed { background: var(--err); }
.tl-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.tl-line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tl-name { font-size: 12px; font-weight: 500; }
.tl-who { font-size: 12px; }
.tl-input { font-size: 11px; color: var(--muted); background: var(--sunk); padding: 4px 8px; border-radius: 6px; overflow-wrap: anywhere; white-space: pre-wrap; }
.tl-error { font-size: 12px; color: var(--err); overflow-wrap: anywhere; }
.mail-item { grid-template-columns: minmax(0, 1fr); row-gap: 2px; padding: 8px 10px; }
.mail-subject { font-family: Geist, sans-serif; font-size: 13px; }
.mail-clear { margin-top: 12px; align-self: flex-start; }
.mail-text { margin: 0; max-height: 520px; overflow: auto; }
.mail-html { width: 100%; min-height: 360px; border: 1px solid var(--line); border-radius: 10px; background: #FFFFFF; }
.tl-timers { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
`;

function darkTokens(selector: string): string {
  return `${selector} {
  color-scheme: dark;
  --bg: #0E0F12; --panel: #16171B; --sunk: #1C1D22; --ink: #ECECE8; --muted: #A0A2A9;
  --line: #2A2B31;
  --sig: #FF7A33; --sig-soft: #3A2214; --sig-ink: #FFB488;
  --srv: #7391FF; --srv-soft: #1B2347; --srv-ink: #B5C4FF;
  --ok: #4CC28A; --ok-soft: #14301F;
  --err: #FF8A7A; --err-soft: #3A1714;
  --warn-soft: #33270F; --warn-ink: #F5C969;
  --link: #B5C4FF;
  --shadow-pop: 0 2px 4px rgba(0,0,0,0.4), 0 24px 48px rgba(0,0,0,0.5);
}`;
}
