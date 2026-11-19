// PRD-154 step 4: the build screen's and History's stylesheet, in the workbench's tokens, after
// the approved Review.dc.html and History.dc.html.

export const BUILD_CSS = `
.bs { min-height: 100vh; }
.bs-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); flex-wrap: wrap; }
.bs-branch { font-family: "Geist Mono", ui-monospace, monospace; font-size: 12.5px; color: var(--wb-muted); overflow-wrap: anywhere; }
.bs-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.bs-actions .wb-btn { min-height: 40px; padding: 9px 14px; border-radius: 10px; font-size: 14px; }
.bs-error { margin: 12px 20px 0; }
.bs-body { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.bs-progress { flex: 1 1 380px; max-width: 460px; min-width: 0; border-right: 1px solid var(--wb-line); background: var(--wb-panel); padding: 20px; display: flex; flex-direction: column; gap: 18px; box-sizing: border-box; }
.bs-progress h1 { margin: 0; font-size: 20px; font-weight: 600; }
.bs-intro { margin: 6px 0 0; font-size: 14px; color: var(--wb-muted); line-height: 1.5; }
.bs-sections { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; font-size: 14px; }
.bs-section { display: flex; gap: 10px; align-items: flex-start; }
.bs-mark { flex: 0 0 14px; line-height: 22px; }
.bs-section[data-tone="ok"] .bs-mark { color: #15803D; }
.bs-section[data-tone="run"] .bs-mark { color: var(--wb-srv); }
.bs-section[data-tone="fail"] .bs-mark { color: var(--wb-err); }
.bs-section[data-tone="wait"] .bs-mark { color: var(--wb-line-2); }
.bs-section details { flex: 1; min-width: 0; }
.bs-section summary { cursor: pointer; line-height: 22px; list-style: none; }
.bs-section summary::-webkit-details-marker { display: none; }
.bs-section summary::after { content: "›"; display: inline-block; margin-left: 6px; color: var(--wb-muted); transition: transform 0.15s; }
.bs-section details[open] > summary::after { transform: rotate(90deg); }
.wb-by[data-by="studio"] { color: var(--wb-muted); }
.bs-prov { margin-left: 6px; color: var(--wb-muted); }
.bs-section[data-tone="ok"] .bs-prov:empty, .bs-section[data-tone="wait"] .bs-prov:empty { display: none; }
.bs-check-summary { margin: 4px 0 0; font-size: 13px; color: var(--wb-ink-2); }
.bs-lines { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; }
.bs-lines li { display: flex; gap: 8px; align-items: baseline; min-width: 0; }
.bs-line-mark { flex: 0 0 12px; color: var(--wb-muted); }
.bs-line-text { flex: 1; min-width: 0; font-family: "Geist Mono", ui-monospace, monospace; overflow-wrap: anywhere; }
.bs-summary { margin: 0; font-size: 13.5px; color: var(--wb-ink-2); line-height: 1.5; white-space: pre-wrap; }
.bs-box { padding: 14px; border: 1px solid var(--wb-line); border-radius: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13.5px; }
.bs-box a { color: var(--wb-srv); text-decoration: none; }
.bs-box a:hover { color: var(--wb-srv-ink); text-decoration: underline; }
.bs-box-title { font-size: 12px; font-weight: 500; color: var(--wb-ink-2); text-transform: uppercase; letter-spacing: 0.06em; }
.bs-left { border-color: #FED7AA; background: var(--wb-sig-soft); color: #7C2D12; }
.bs-left .bs-box-title { color: #7C2D12; text-transform: none; letter-spacing: 0; font-size: 13.5px; font-weight: 600; }
.bs-left ul { margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 4px; }
.bs-note { margin: 0; font-size: 12.5px; color: var(--wb-muted); }
.bs-app { flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; background: var(--wb-bg); }
.bs-appbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 14px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); font-size: 12.5px; flex-wrap: wrap; }
.bs-appbar-right { display: flex; gap: 6px; align-items: center; }
.bs-role { display: inline-flex; gap: 6px; align-items: center; color: var(--wb-muted); }
.bs-role select { font-family: inherit; font-size: 12.5px; padding: 4px 8px; min-height: 32px; border: 1px solid var(--wb-line-2); border-radius: 8px; background: var(--wb-panel); color: var(--wb-ink); }
.bs-phone { width: 32px; height: 32px; border: 1px solid var(--wb-line-2); background: var(--wb-panel); color: var(--wb-ink-2); }
.bs-phone[aria-pressed="true"] { background: var(--wb-ink); color: #FFFFFF; border-color: var(--wb-ink); }
.bs-stage { flex: 1; padding: 20px; display: flex; justify-content: center; min-height: 0; }
.bs-frame { width: 100%; min-height: 560px; }
.bs-frame[data-narrow="true"] { max-width: 390px; }
.bs-diff { position: fixed; inset: 64px 20px 20px auto; width: min(720px, calc(100vw - 40px)); background: var(--wb-panel); border: 1px solid var(--wb-line); border-radius: 14px; box-shadow: 0 12px 40px rgba(24, 24, 27, 0.16); display: flex; flex-direction: column; overflow: hidden; z-index: 20; }
.bs-diff-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; border-bottom: 1px solid var(--wb-line); }
.bs-diff-head h2 { margin: 0; font-size: 15px; font-weight: 600; }
.bs-diff-list { list-style: none; margin: 0; padding: 0; overflow: auto; flex: 0 1 auto; max-height: 45%; }
.bs-diff-file { width: 100%; display: flex; justify-content: space-between; gap: 10px; padding: 9px 14px; border: 0; border-bottom: 1px solid var(--wb-bg); background: transparent; cursor: pointer; text-align: left; font-size: 12.5px; color: var(--wb-ink); }
.bs-diff-file:hover { background: var(--wb-soft); }
.bs-diff-file .mono { overflow-wrap: anywhere; min-width: 0; }
.bs-diff-meta { display: flex; gap: 10px; white-space: nowrap; }
.bs-patch { border-top: 1px solid var(--wb-line); padding: 10px 14px; overflow: auto; flex: 1 1 auto; font-size: 12px; }
.bs-patch pre { margin: 8px 0 0; font-family: "Geist Mono", ui-monospace, monospace; white-space: pre; }

/* History */
.hs { flex: 1; display: flex; min-height: 0; }
.hs-loading { padding: 20px; }
.hs-body { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.hs-list { flex: 1 1 460px; max-width: 560px; min-width: 0; border-right: 1px solid var(--wb-line); background: var(--wb-panel); padding: 20px; display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; }
.hs-list h1 { margin: 0 0 10px; font-size: 18px; font-weight: 600; }
.hs-list ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.hs-entry { width: 100%; display: flex; gap: 12px; padding: 12px 10px; border-radius: 10px; border: 0; background: transparent; text-align: left; cursor: pointer; color: var(--wb-ink); font-family: inherit; }
.hs-entry:hover { background: var(--wb-soft); }
.hs-entry[aria-current="true"] { background: var(--wb-bg); }
.hs-dot { flex: 0 0 10px; height: 10px; margin-top: 6px; border-radius: 999px; background: var(--wb-line-2); }
.hs-dot[data-kind="now"] { background: var(--wb-ink); }
.hs-dot[data-kind="kept"] { background: var(--wb-srv); }
.hs-dot[data-kind="you"] { background: #A1A1AA; }
.hs-entry-text { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.hs-subject { font-weight: 500; font-size: 14px; overflow-wrap: anywhere; }
.hs-meta { font-size: 12.5px; color: var(--wb-muted); }
.hs-branches h2 { margin: 14px 0 6px; font-size: 13px; font-weight: 600; color: var(--wb-ink-2); }
.hs-branches ul { margin: 0; padding: 0 0 0 16px; font-size: 12.5px; color: var(--wb-muted); }
.hs-detail { flex: 999 1 480px; min-width: 0; padding: 20px; display: flex; flex-direction: column; gap: 14px; box-sizing: border-box; }
.hs-detail-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.hs-detail-head h2 { margin: 0; font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
.hs-files { list-style: none; margin: 0; padding: 0; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); font-family: "Geist Mono", ui-monospace, monospace; font-size: 12.5px; }
.hs-files li { display: flex; justify-content: space-between; gap: 8px; padding: 9px 12px; border-bottom: 1px solid var(--wb-bg); }
.hs-files li:last-child { border-bottom: 0; }
.hs-files .mono { overflow-wrap: anywhere; min-width: 0; }
.hs-files .wb-by[data-by="you"] { color: var(--wb-muted); }
.hs-preview { min-height: 420px; }
.hs-explain { margin: 0; padding: 12px 14px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); font-size: 13px; color: var(--wb-ink-2); line-height: 1.5; }

@media (max-width: 900px) {
  .bs-progress, .hs-list { max-width: none; border-right: 0; border-bottom: 1px solid var(--wb-line); }
  .bs-stage { padding: 12px; }
}
@media (max-width: 640px) {
  .bs-head { padding: 10px 12px; }
  .bs-actions .wb-btn { flex: 1 1 auto; justify-content: center; }
  .bs-progress { padding: 16px; }
  .bs-frame { min-height: 480px; }
  .bs-diff { inset: 12px; width: auto; }
  .hs-list, .hs-detail { padding: 16px; }
}
`;
