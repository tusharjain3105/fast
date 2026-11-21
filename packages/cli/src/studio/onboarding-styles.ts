// PRD-154 step 3: onboarding's stylesheet, in the workbench's tokens (--wb-*), after the
// approved Main and Questionnaire designs: a centred prompt box, then a white conversation
// column beside the blueprint on the warm page background.

export const ONBOARDING_CSS = `
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.ob { min-height: 100vh; display: flex; flex-direction: column; background: var(--wb-soft); color: var(--wb-ink); font-family: Geist, ui-sans-serif, system-ui, sans-serif; font-size: 14px; }
.ob :focus-visible { outline: 2px solid var(--wb-srv); outline-offset: 2px; }
.ob button, .ob input, .ob textarea, .ob select { font-family: inherit; }
.ob .mono { font-family: "Geist Mono", ui-monospace, Menlo, monospace; }
.ob-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ob-muted { color: var(--wb-muted); font-size: 12.5px; }
.ob-hint { color: var(--wb-muted); font-size: 12px; }
.ob-error { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--wb-err-soft); color: var(--wb-err); font-size: 13px; overflow-wrap: anywhere; }
.ob-note { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--wb-warn-soft); color: var(--wb-warn); font-size: 13.5px; line-height: 1.5; }
.ob-link { background: transparent; border: 0; padding: 4px 2px; color: var(--wb-srv); cursor: pointer; font-size: 13.5px; text-decoration: underline; text-underline-offset: 2px; min-height: 32px; }
.ob-link:hover { color: var(--wb-srv-ink); }
.ob-quiet { color: var(--wb-muted); }
.ob-loading { align-items: center; justify-content: center; color: var(--wb-muted); }
.ob-brand { display: flex; align-items: center; gap: 10px; min-width: 0; font-weight: 600; font-size: 16px; }

/* start */
.ob-start-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 28px; flex-wrap: wrap; }
.ob-status { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--wb-ink-2); padding: 6px 12px; border-radius: 999px; background: var(--wb-panel); border: 1px solid var(--wb-line); }
.ob-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--wb-line-2); flex: none; }
.ob-status[data-tone="ok"] .ob-dot { background: #15803D; }
.ob-status[data-tone="warn"] .ob-dot { background: #D97706; }
.ob-start-main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px 24px 96px; gap: 28px; }
.ob-start-main h1 { margin: 0; font-size: 44px; line-height: 1.1; font-weight: 600; letter-spacing: -0.025em; text-align: center; }
.ob-start-main > .ob-note, .ob-start-main > .ob-error { width: 100%; max-width: 780px; box-sizing: border-box; }
.ob-prompt { width: 100%; max-width: 780px; display: flex; flex-direction: column; border: 1px solid var(--wb-line-2); border-radius: 20px; background: var(--wb-panel); box-shadow: 0 1px 2px rgba(24,24,27,0.04), 0 12px 32px rgba(24,24,27,0.06); box-sizing: border-box; }
.ob-prompt:focus-within { border-color: var(--wb-ink-2); }
.ob-prompt textarea { font-size: 18px; line-height: 1.55; padding: 22px 24px 8px; border: 0; border-radius: 20px 20px 0 0; background: transparent; color: var(--wb-ink); resize: none; min-width: 0; }
.ob-prompt textarea:focus { outline: none; }
.ob-prompt textarea::placeholder { color: #A1A1AA; }
.ob-prompt-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px 12px 16px; flex-wrap: wrap; }
.ob-tool { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; padding: 8px 12px; min-height: 40px; border-radius: 10px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-ink-2); cursor: pointer; }
.ob-tool:hover, .ob-tool[aria-pressed="true"] { background: var(--wb-bg); color: var(--wb-ink); }
.ob-go, .ob-build { display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; min-height: 44px; border-radius: 12px; border: 0; background: var(--wb-ink); color: #FFFFFF; font-size: 15px; font-weight: 500; cursor: pointer; }
.ob-go:hover, .ob-build:hover { background: #27272A; }
.ob-go[disabled], .ob-build[disabled] { opacity: 0.5; cursor: default; }
.ob-attached { display: flex; flex-direction: column; gap: 8px; padding: 4px 16px 0; }
.ob-attachment { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; padding: 2px 4px 2px 10px; border-radius: 8px; background: var(--wb-srv-soft); color: var(--wb-srv-ink); max-width: 100%; overflow-wrap: anywhere; }
.ob-attachment button { border: 0; background: transparent; color: inherit; cursor: pointer; font-size: 16px; width: 28px; height: 28px; border-radius: 6px; }
.ob-site { display: flex; flex-direction: column; gap: 4px; padding: 4px 8px 0; }
.ob-site label { font-size: 12.5px; color: var(--wb-ink-2); }
.ob-site input { font-size: 14px; padding: 8px 10px; border: 1px solid var(--wb-line-2); border-radius: 8px; color: var(--wb-ink); min-width: 0; }
.ob-examples { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 780px; }
.ob-examples button { font-size: 13.5px; padding: 9px 14px; min-height: 40px; border-radius: 999px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-ink-2); cursor: pointer; }
.ob-examples button:hover { color: var(--wb-ink); border-color: var(--wb-line-2); }
.ob-foot { margin: 0; font-size: 13px; color: var(--wb-muted); text-align: center; max-width: 620px; line-height: 1.6; }
.ob-foot .ob-link { font-size: 13px; min-height: 0; padding: 0; }

/* plan screens */
.ob-plan { background: var(--wb-soft); }
.ob-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--wb-line); background: var(--wb-panel); flex-wrap: wrap; }
.ob-app-name { border: 0; background: transparent; font-weight: 600; font-size: 15px; color: var(--wb-ink); padding: 4px 6px; margin-left: -6px; border-radius: 6px; cursor: text; overflow-wrap: anywhere; text-align: left; }
.ob-app-name:hover { background: var(--wb-bg); }
.ob-name-input { font-size: 15px; font-weight: 600; padding: 6px 8px; border: 1px solid var(--wb-line-2); border-radius: 8px; min-width: 0; width: 220px; max-width: 60vw; }
.ob-build { font-size: 14px; padding: 9px 16px; min-height: 40px; border-radius: 10px; }
.ob-issues { margin: 12px 20px 0; padding: 12px 14px; border-radius: 12px; background: var(--wb-err-soft); color: var(--wb-err); font-size: 13.5px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.ob-issues ul { margin: 0; padding-left: 18px; }
.ob-plan > .ob-error { margin: 12px 20px 0; }
.ob-body { flex: 1; display: flex; flex-wrap: wrap; min-height: 0; }
.ob-conversation { flex: 1 1 440px; max-width: 560px; min-width: 0; display: flex; flex-direction: column; border-right: 1px solid var(--wb-line); background: var(--wb-panel); max-height: calc(100vh - 65px); position: sticky; top: 0; }
.ob-thread { flex: 1; padding: 20px; display: flex; flex-direction: column; gap: 16px; overflow: auto; font-size: 14.5px; line-height: 1.55; }
.ob-user { align-self: flex-end; max-width: 85%; padding: 12px 14px; border-radius: 14px 14px 4px 14px; background: var(--wb-bg); white-space: pre-wrap; overflow-wrap: anywhere; }
.ob-say { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.ob-working { display: flex; align-items: center; gap: 8px; color: var(--wb-muted); font-size: 13.5px; flex-wrap: wrap; }
.ob-question { display: flex; flex-direction: column; gap: 8px; }
.ob-ask { margin: 0; }
.ob-ask strong { font-weight: 600; }
.ob-why { margin: 0; font-size: 13px; color: var(--wb-muted); }
.ob-options { display: flex; gap: 6px; flex-wrap: wrap; }
.ob-options-long { flex-direction: column; }
.ob-option { text-align: left; font-size: 13.5px; padding: 8px 12px; min-height: 40px; border-radius: 999px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-ink); cursor: pointer; display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ob-options-long .ob-option { border-radius: 10px; min-height: 44px; font-size: 14px; padding: 10px 12px; }
.ob-option:hover { border-color: var(--wb-line-2); background: var(--wb-soft); }
.ob-option[data-recommended="true"] { border-color: var(--wb-srv); background: var(--wb-srv-soft); }
.ob-rec { color: var(--wb-srv); font-size: 12.5px; }
.ob-later { color: var(--wb-muted); }
.ob-option[disabled] { cursor: default; opacity: 0.55; }
.ob-option[aria-pressed="true"] { opacity: 1; border-color: var(--wb-ink); background: var(--wb-soft); }
.ob-composer { padding: 12px; border-top: 1px solid var(--wb-line); display: flex; gap: 8px; align-items: flex-end; }
.ob-composer textarea { flex: 1; font-size: 14.5px; line-height: 1.5; padding: 10px 12px; border: 1px solid var(--wb-line-2); border-radius: 12px; resize: none; color: var(--wb-ink); min-width: 0; background: var(--wb-panel); }
.ob-composer textarea[disabled] { background: var(--wb-bg); }
.ob-send { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 12px; border: 0; background: var(--wb-ink); color: #FFFFFF; cursor: pointer; flex: none; }
.ob-send[disabled] { opacity: 0.5; cursor: default; }

/* forms */
.ob-group { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
.ob-group legend { font-size: 12px; font-weight: 500; color: var(--wb-ink-2); text-transform: uppercase; letter-spacing: 0.06em; padding: 0; margin-bottom: 4px; }
.ob-q { display: flex; flex-direction: column; gap: 6px; }
.ob-q-head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.ob-q-head label { font-weight: 500; font-size: 14px; }
.ob-source { font-size: 11.5px; padding: 1px 6px; border-radius: 6px; background: var(--wb-bg); color: var(--wb-muted); }
.ob-source[data-source="you"] { background: var(--wb-ok-soft); color: var(--wb-ok); }
.ob-source[data-source="claude"] { background: var(--wb-sig-soft); color: var(--wb-sig-ink); }
.ob-q-head .ob-link { min-height: 0; padding: 0; font-size: 12.5px; }
.ob-toggles { display: flex; gap: 6px; flex-wrap: wrap; }
.ob-toggle { font-size: 13px; padding: 7px 11px; min-height: 36px; border-radius: 999px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-ink-2); cursor: pointer; }
.ob-toggle:hover { border-color: var(--wb-line-2); }
.ob-toggle[aria-pressed="true"], .ob-toggle[aria-checked="true"] { background: var(--wb-ink); border-color: var(--wb-ink); color: #FFFFFF; }
.ob-text { font-size: 14px; padding: 8px 10px; border: 1px solid var(--wb-line-2); border-radius: 8px; color: var(--wb-ink); min-width: 0; font-family: "Geist Mono", ui-monospace, monospace; }

/* blueprint */
.ob-blueprint { flex: 999 1 560px; min-width: 0; padding: 20px; display: flex; flex-direction: column; gap: 16px; }
.ob-blueprint-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.ob-blueprint h2 { margin: 0; font-size: 16px; font-weight: 600; }
.ob-tabs { display: flex; gap: 4px; padding: 3px; border-radius: 10px; background: var(--wb-bg); }
.ob-tabs button { font-size: 13px; padding: 6px 12px; min-height: 32px; border: 0; border-radius: 8px; background: transparent; color: var(--wb-muted); cursor: pointer; }
.ob-tabs button[aria-selected="true"] { background: var(--wb-panel); color: var(--wb-ink); box-shadow: 0 1px 2px rgba(24,24,27,0.06); }
.ob-views { display: flex; flex-direction: column; gap: 14px; }
.ob-grid { display: grid; grid-template-columns: repeat(var(--cols, 3), minmax(0, 1fr)); gap: 14px; }
.ob-grid[data-count="1"] { --cols: 1; }
.ob-grid[data-count="2"] { --cols: 2; }
.ob-grid[data-count="4"] { --cols: 4; }
.ob-card { padding: 14px; border: 1px solid var(--wb-line); border-radius: 14px; background: var(--wb-panel); display: flex; flex-direction: column; gap: 8px; min-width: 0; text-align: left; font-size: 13.5px; color: var(--wb-ink); }
button.ob-card { cursor: pointer; font: inherit; font-size: 13.5px; }
button.ob-card:hover { border-color: var(--wb-line-2); }
.ob-card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ob-card-head .ob-link { min-height: 0; padding: 0; font-size: 12.5px; }
.ob-card-title { font-size: 12px; font-weight: 500; color: var(--wb-ink-2); text-transform: uppercase; letter-spacing: 0.06em; }
.ob-card-title[data-tone="sig"] { color: var(--wb-sig-ink); }
.ob-card-title[data-tone="srv"] { color: var(--wb-srv); }
.ob-routes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.ob-item { width: 100%; display: flex; align-items: center; gap: 6px; text-align: left; font-size: 12.5px; padding: 4px 6px; margin: 0 -6px; border: 0; border-radius: 6px; background: transparent; color: var(--wb-ink); cursor: pointer; overflow-wrap: anywhere; min-height: 28px; box-sizing: content-box; }
.ob-item > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.ob-item:hover { background: var(--wb-bg); }
.ob-kind { font-size: 11px; color: var(--wb-muted); }
.ob-add { align-self: flex-start; border: 0; background: transparent; color: var(--wb-muted); font-size: 12.5px; padding: 4px 0; cursor: pointer; min-height: 28px; }
.ob-add:hover { color: var(--wb-ink); text-decoration: underline; }
.ob-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ob-entity { font-size: 12.5px; padding: 6px 10px; border-radius: 8px; border: 0; background: var(--wb-srv-soft); color: var(--wb-srv-ink); cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
.ob-entity:hover { background: #DBEAFE; }
.ob-fresh { background: var(--wb-ok-soft); color: var(--wb-ok); }
.ob-entity.ob-fresh { background: var(--wb-ok-soft); color: var(--wb-ok); }
.ob-card.ob-fresh { border-color: #BBF7D0; }
.ob-new { font-size: 11px; font-weight: 500; color: var(--wb-ok); font-family: Geist, system-ui, sans-serif; }
.ob-flash { animation: ob-flash 2.4s ease-out 1; }
@keyframes ob-flash { 0% { box-shadow: 0 0 0 3px #86EFAC; } 100% { box-shadow: 0 0 0 0 rgba(134,239,172,0); } }
@media (prefers-reduced-motion: reduce) { .ob-flash { animation: none; } }
.ob-entities { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.ob-entity-name { font-weight: 600; font-size: 13.5px; display: inline-flex; gap: 6px; align-items: baseline; }
.ob-fields { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12.5px; }
.ob-fields li { display: flex; justify-content: space-between; gap: 8px; }
.ob-relations { font-size: 12px; color: var(--wb-srv); }
.ob-steps { margin: 0; padding-left: 18px; font-size: 13px; color: var(--wb-ink-2); }
.ob-lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.ob-lines li[data-tone="wait"] { color: var(--wb-sig-ink); }
.ob-lines li[data-tone="muted"] { color: var(--wb-muted); }
.ob-lines li[data-tone="err"] { color: var(--wb-err); }
.ob-assumed { font-size: 12.5px; color: var(--wb-ink-2); }
.ob-assumed summary { cursor: pointer; color: var(--wb-muted); }
.ob-assumed ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.ob-skeleton span:not(.ob-card-title) { height: 12px; border-radius: 6px; background: var(--wb-bg); }
.ob-updating { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--wb-srv-soft); color: var(--wb-srv-ink); font-size: 13px; }
.ob-editor { padding: 14px; border: 1px solid var(--wb-ink-2); border-radius: 14px; background: var(--wb-panel); display: flex; flex-direction: column; gap: 10px; box-shadow: 0 8px 24px rgba(24,24,27,0.08); }
.ob-editor-head h3 { margin: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.ob-field { display: flex; flex-direction: column; gap: 4px; }
.ob-field label { font-size: 12.5px; color: var(--wb-ink-2); }
.ob-field input, .ob-field textarea, .ob-field select { font-size: 13.5px; padding: 8px 10px; border: 1px solid var(--wb-line-2); border-radius: 8px; color: var(--wb-ink); background: var(--wb-panel); min-width: 0; }
.ob-field textarea { font-family: "Geist Mono", ui-monospace, monospace; font-size: 12.5px; }

/* handoff */
.ob-handoff { flex: 1; display: flex; align-items: flex-start; justify-content: center; padding: 48px 20px; }
.ob-handoff-card { max-width: 640px; width: 100%; padding: 24px; gap: 14px; }
.ob-handoff-card h1 { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -0.01em; }
.ob-handoff-card p { margin: 0; line-height: 1.55; }

@media (max-width: 1000px) {
  .ob-grid, .ob-grid[data-count] { --cols: 2; }
}
@media (max-width: 900px) {
  .ob-conversation { max-width: none; flex-basis: 100%; border-right: 0; border-bottom: 1px solid var(--wb-line); position: static; max-height: none; }
  .ob-thread { max-height: 70vh; }
}
@media (max-width: 640px) {
  .ob-start-head { padding: 12px 16px; }
  .ob-start-main { padding: 16px 16px 48px; gap: 20px; justify-content: flex-start; }
  .ob-start-main h1 { font-size: 30px; }
  .ob-prompt textarea { font-size: 16px; padding: 16px 16px 8px; }
  .ob-head { padding: 10px 16px; }
  .ob-blueprint { padding: 16px; }
  .ob-thread { padding: 16px; }
  .ob-grid, .ob-grid[data-count] { --cols: 1; }
  .ob-issues, .ob-plan > .ob-error { margin: 12px 16px 0; }
}
`;
