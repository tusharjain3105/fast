// PRD-154 step 5: Project settings' stylesheet, in the workbench's tokens, after the approved
// Settings.dc.html. Paragraphs run the panel's full width.

export const SETTINGS_CSS = `
.st { flex: 1; display: flex; flex-direction: column; min-height: 0; background: var(--wb-soft); }
.st-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 32px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); flex-wrap: wrap; }
.st-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.st-app { font-size: 13px; color: var(--wb-srv); overflow-wrap: anywhere; }
.st-head h1 { margin: 0; font-size: 22px; font-weight: 600; }
.st-sub { font-size: 13px; color: var(--wb-muted); }
.st-body { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.st-nav { flex: 0 1 220px; border-right: 1px solid var(--wb-line); background: var(--wb-panel); padding: 16px 12px; display: flex; flex-direction: column; gap: 2px; font-size: 14px; }
.st-nav button { text-align: left; border: 0; background: transparent; padding: 10px 12px; min-height: 40px; border-radius: 8px; color: var(--wb-ink-2); cursor: pointer; font-size: 14px; }
.st-nav button:hover { background: var(--wb-bg); }
.st-nav button[aria-current="page"] { background: var(--wb-bg); color: var(--wb-ink); font-weight: 500; }
.st-main { flex: 999 1 560px; min-width: 0; padding: 28px 32px 112px; display: flex; flex-direction: column; gap: 18px; }
.st-section { display: flex; flex-direction: column; gap: 18px; }
.st-intro { display: flex; flex-direction: column; gap: 8px; }
.st-intro h2 { margin: 0; font-size: 18px; font-weight: 600; }
.st-intro p { margin: 0; font-size: 14px; color: var(--wb-muted); line-height: 1.5; }
.st-label { display: block; font-size: 12px; color: var(--wb-muted); margin-bottom: 4px; }
.st-original { padding: 14px 16px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-bg); font-size: 14px; color: var(--wb-ink-2); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.st-added { display: block; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--wb-line); }
.st-field { display: flex; flex-direction: column; gap: 6px; }
.st-field label { font-size: 13px; font-weight: 500; }
.st-field textarea { font-family: inherit; font-size: 15px; line-height: 1.5; padding: 14px; border: 1px solid var(--wb-line-2); border-radius: 12px; background: var(--wb-panel); color: var(--wb-ink); resize: vertical; }
.st-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.st-big { min-height: 44px; padding: 10px 18px; border-radius: 10px; font-size: 14px; font-weight: 500; }
.st-hint { font-size: 13px; color: var(--wb-muted); }
.st-card { padding: 18px 20px; border: 1px solid var(--wb-line); border-radius: 14px; background: var(--wb-panel); display: flex; flex-direction: column; gap: 12px; }
.st-card p { margin: 0; font-size: 14px; line-height: 1.5; }
.st-proposal { border-color: var(--wb-srv); }
.st-card-wait { border-style: dashed; color: var(--wb-ink-2); }
.st-card-head { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.st-card-head h3 { margin: 0; font-size: 15px; font-weight: 600; }
.st-card-head span { font-size: 13px; color: var(--wb-muted); }
.st-message { color: var(--wb-ink-2); }
.st-card ul { margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 6px; font-size: 14px; line-height: 1.5; }
.st-card code, .st-files code { font-family: "Geist Mono", ui-monospace, monospace; font-size: 13px; overflow-wrap: anywhere; }
.st-skipped { font-size: 13px !important; color: var(--wb-muted); }
.st-note { padding: 14px 16px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); font-size: 13.5px; color: var(--wb-ink-2); display: flex; gap: 10px; align-items: flex-start; }
.st-note svg { flex: 0 0 auto; margin-top: 1px; color: var(--wb-sig-ink); }
.st-error { margin: 0; padding: 10px 14px; border-radius: 10px; background: var(--wb-err-soft); color: var(--wb-err); font-size: 13.5px; }
.st-off { border-color: #FED7AA; background: var(--wb-sig-soft); color: #7C2D12; }
.st-files { list-style: none; padding: 0 !important; }
.st-caps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-panel); }
.st-cap { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--wb-line); flex-wrap: wrap; }
.st-cap:first-child { border-top: 0; }
.st-cap-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.st-cap-name { font-size: 14px; font-weight: 500; }
.st-cap-state { font-size: 12.5px; color: var(--wb-muted); }
.st-cap[data-on="true"] .st-cap-name::before { content: "●"; color: var(--wb-ok); margin-right: 8px; font-size: 10px; vertical-align: 2px; }
.st-cap[data-on="false"] .st-cap-name::before { content: "○"; color: var(--wb-line-2); margin-right: 8px; font-size: 10px; vertical-align: 2px; }
@media (max-width: 720px) {
  .st-head { padding: 16px; }
  .st-main { padding: 16px 16px 112px; }
  .st-nav { flex: 1 1 100%; flex-direction: row; border-right: 0; border-bottom: 1px solid var(--wb-line); padding: 8px 16px; overflow-x: auto; }
}
`;
