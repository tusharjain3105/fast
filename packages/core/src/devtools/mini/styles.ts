// Dev only (PRD-85 FR3): the mini studio's stylesheet, adopted by its shadow root so neither
// the app's CSS nor this one crosses the boundary. Tokens are Studio 2's (PRD-81): warm
// light ground, Geist and Geist Mono, orange for the browser and reactive work, blue for the
// server and its data. Light unless the page is dark (`.dark` on the root).

export const MINI_CSS = `
:host {
  all: initial !important;
  position: fixed !important;
  top: 0 !important; left: 0 !important;
  width: 0 !important; height: 0 !important;
  z-index: 2147483646 !important;
  display: block !important;
}
.root {
  --bg: #F4F4F0; --panel: #FFFFFF; --sunk: #EDEDE8; --ink: #15161A; --muted: #5B5D65;
  --line: #E0E0DA;
  --sig: #E8590C; --sig-soft: #FDEBDD; --sig-ink: #9E3B08;
  --srv: #2F5BEA; --srv-soft: #E4EAFD; --srv-ink: #1F3FB0;
  --ok: #1E7F4F; --ok-soft: #DFF2E8;
  --err: #B42318; --err-soft: #FDE7E4;
  --link: #1F3FB0;
  --shadow-pop: 0 2px 4px rgba(0,0,0,0.06), 0 24px 48px rgba(0,0,0,0.16);
  color-scheme: light;
  color: var(--ink);
  font-family: Geist, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px; line-height: 1.4; font-weight: 400;
  -webkit-font-smoothing: antialiased;
  text-align: left;
}
.root.dark {
  --bg: #0E0F12; --panel: #16171B; --sunk: #1C1D22; --ink: #ECECE8; --muted: #A0A2A9;
  --line: #2A2B31;
  --sig: #FF7A33; --sig-soft: #3A2214; --sig-ink: #FFB488;
  --srv: #7391FF; --srv-soft: #1B2347; --srv-ink: #B5C4FF;
  --ok: #4CC28A; --ok-soft: #14301F;
  --err: #FF8A7A; --err-soft: #3A1714;
  --link: #B5C4FF;
  --shadow-pop: 0 2px 4px rgba(0,0,0,0.4), 0 24px 48px rgba(0,0,0,0.5);
  color-scheme: dark;
}
*, *::before, *::after { box-sizing: border-box; }
button { font: inherit; color: inherit; margin: 0; }
a { color: var(--link); }
button:focus-visible, a:focus-visible {
  outline: 2px solid var(--srv); outline-offset: 2px;
}
.mono { font-family: "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace; }
.muted { color: var(--muted); }
.sr-only {
  position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* ---------------------------------------------------------------- dock */
.dock {
  position: fixed; display: flex; flex-direction: column; gap: 8px;
  max-width: calc(100vw - 24px);
}
.dock.top-left { top: 16px; left: 16px; align-items: flex-start; }
.dock.top-right { top: 16px; right: 16px; align-items: flex-end; }
.dock.bottom-left { bottom: 16px; left: 16px; align-items: flex-start; flex-direction: column-reverse; }
.dock.bottom-right { bottom: 16px; right: 16px; align-items: flex-end; flex-direction: column-reverse; }
@media (max-width: 480px) {
  .dock.top-left, .dock.bottom-left { left: 12px; }
  .dock.top-right, .dock.bottom-right { right: 12px; }
  .dock.top-left, .dock.top-right { top: 12px; }
  .dock.bottom-left, .dock.bottom-right { bottom: 12px; }
}

/* ---------------------------------------------------------------- pill */
.pill {
  min-height: 44px; max-width: 100%; padding: 0 14px 0 10px;
  display: inline-flex; align-items: center; gap: 10px;
  border: 1px solid var(--line); border-radius: 999px;
  background: var(--panel); color: var(--ink); box-shadow: var(--shadow-pop);
  cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none;
  white-space: nowrap; overflow: hidden;
}
.pill:hover { background: var(--sunk); }
.pill.dragging { cursor: grabbing; }
.mark {
  width: 24px; height: 24px; flex: none; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--ink); color: var(--panel); font-weight: 700; font-size: 13px;
}
.route { font-weight: 500; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px;
  background: var(--srv-soft); color: var(--srv-ink); font-size: 12px; flex: none;
}
.chip.sig { background: var(--sig-soft); color: var(--sig-ink); }
.chip.ok { background: var(--ok-soft); color: var(--ok); }
.chip.err { background: var(--err-soft); color: var(--err); }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; background: var(--ok); }
.dot.sig { background: var(--sig); }
.dot.srv { background: var(--srv); }
.dot.off { background: var(--muted); }
.pill .title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.bar {
  display: flex; width: 96px; height: 8px; border-radius: 4px; overflow: hidden; flex: none;
  background: var(--sunk);
}
.bar.wide { width: 100%; height: 10px; }
.bar span { display: block; height: 100%; min-width: 2px; }
.bar .client { background: var(--sig); }
.bar .server { background: var(--srv); }
.stat { font-size: 12px; color: var(--muted); flex: none; }

/* ---------------------------------------------------------------- cards */
.card {
  width: min(380px, calc(100vw - 24px)); background: var(--panel); color: var(--ink);
  border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow-pop);
  padding: 14px; display: flex; flex-direction: column; gap: 10px;
}
.card.error { border-color: var(--err); }
.card.mismatch { border-color: var(--sig); }
.card-head { display: flex; align-items: center; gap: 8px; }
.card-title { font-weight: 600; flex: 1; min-width: 0; }
.card-msg { margin: 0; font-size: 12px; overflow-wrap: anywhere; }
.sides { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.side { background: var(--sunk); border-radius: 8px; padding: 8px; min-width: 0; }
.side .k { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.side .v { overflow-wrap: anywhere; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.btn {
  min-height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 10px;
  background: var(--panel); color: var(--ink); cursor: pointer; white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  text-decoration: none; font-size: 12px;
}
.btn:hover { background: var(--sunk); }
.btn-primary { border-color: var(--ink); background: var(--ink); color: var(--panel); font-weight: 600; }
.btn-primary:hover { background: var(--ink); opacity: 0.88; }
.icon-btn {
  width: 36px; height: 36px; flex: none; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--muted);
  cursor: pointer; text-decoration: none; font-size: 14px; line-height: 1;
}
.icon-btn:hover { color: var(--ink); background: var(--sunk); }
.icon-btn[aria-pressed="true"] { background: var(--sig-soft); border-color: var(--sig); color: var(--sig-ink); }
.note { font-size: 12px; color: var(--muted); }

/* ---------------------------------------------------------------- panel */
.panel {
  width: min(420px, calc(100vw - 24px)); max-height: min(560px, calc(100vh - 32px));
  background: var(--panel); color: var(--ink); border: 1px solid var(--line);
  border-radius: 16px; box-shadow: var(--shadow-pop);
  display: flex; flex-direction: column; overflow: hidden;
}
.panel-head {
  display: flex; align-items: center; gap: 8px; padding: 10px 10px 10px 12px;
  border-bottom: 1px solid var(--line);
}
.panel-head .route { flex: 1; }
.mode-btn {
  min-height: 36px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px;
  background: var(--srv-soft); color: var(--srv-ink); cursor: pointer; font-size: 12px; flex: none;
}
.tabs { display: flex; gap: 4px; padding: 8px 10px 0; border-bottom: 1px solid var(--line); }
.tab {
  min-height: 36px; padding: 0 10px; border: 0; border-bottom: 2px solid transparent;
  background: none; color: var(--muted); cursor: pointer; font-weight: 500;
}
.tab[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--sig); }
.tab:hover { color: var(--ink); }
.tabpanel { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.body { padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.eyebrow {
  font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--muted);
}
.chain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.chain li {
  display: grid; grid-template-columns: 52px 56px 1fr; gap: 8px; align-items: baseline;
  padding: 6px 8px; border-radius: 8px;
}
.chain li:nth-child(odd) { background: var(--bg); }
.chain .at { color: var(--muted); font-size: 12px; text-align: right; }
.chain .kind { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
.kind.event, .kind.signal, .kind.dom { color: var(--sig-ink); }
.kind.rpc, .kind.nav, .kind.sql { color: var(--srv-ink); }
.chain .what { min-width: 0; overflow-wrap: anywhere; }
.chain .what .detail { display: block; color: var(--muted); font-size: 12px; }
.legend { display: flex; gap: 12px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; font-size: 12px; }
.kv > :nth-child(odd) { color: var(--muted); }
.kv > :nth-child(even) { overflow-wrap: anywhere; }
.grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
@media (max-width: 480px) { .grid-4 { grid-template-columns: repeat(2, 1fr); } }
.tile { background: var(--bg); border-radius: 10px; padding: 8px 10px; min-width: 0; }
.tile .k { font-size: 11px; color: var(--muted); }
.tile .v { font-weight: 600; }
.modes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.mode {
  border: 1px solid var(--line); border-radius: 8px; padding: 6px; text-align: center;
  font-size: 12px; color: var(--muted);
}
.mode.current { border-color: var(--srv); background: var(--srv-soft); color: var(--srv-ink); font-weight: 600; }
.mode.suggested { border-color: var(--ok); border-style: dashed; color: var(--ok); }
.signals { width: 100%; border-collapse: collapse; font-size: 12px; }
.signals th { text-align: left; font-weight: 600; color: var(--muted); padding: 4px 6px; }
.signals td { padding: 4px 6px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.empty { color: var(--muted); margin: 0; }

/* ---------------------------------------------------------------- x-ray */
.box {
  position: fixed; pointer-events: none; border-radius: 3px;
  outline: 2px dashed var(--srv); outline-offset: 1px;
}
.box.pinned { outline: 2px solid var(--sig); }
.box.mismatch { outline: 2px solid var(--err); }
.label {
  position: fixed; pointer-events: none; max-width: min(360px, calc(100vw - 16px));
  background: var(--ink); color: var(--panel); border-radius: 8px; padding: 6px 8px;
  font-size: 12px; box-shadow: var(--shadow-pop);
}
.label .sub { display: block; opacity: 0.75; }
`;
