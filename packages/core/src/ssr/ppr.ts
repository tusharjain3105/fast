// ---------------------------------------------------------------------------
// ssr/ppr.ts — Partial Pre-Rendering (PPR) for Fast.
//
// renderPPRShell() pre-renders the static shell at build time: Dynamic holes
// show their fallback content and are marked with data-dynamic-id.
//
// renderPPRHoles() renders the full tree at request time with Dynamic holes
// capturing their children HTML. Returns a Map<id, html> for streaming.
//
// patchDynamicHoles() updates the live DOM by replacing the fallback content
// of each data-dynamic-id element with the rendered hole HTML.
// ---------------------------------------------------------------------------

import {
  _resetDynamicIds,
  _setPPRHolesCaptureMode,
  _setPPRShellMode,
  DYNAMIC_PATCHED_EVENT,
  DYNAMIC_READY_ATTRIBUTE,
} from "../dom/dynamic";
import { _queryAllOutsideTrustedHtml } from "../dom/trusted-html";
import { renderToString } from "./render";

// ---------------------------------------------------------------------------
// renderPPRShell — produce the static shell HTML (fallbacks in Dynamic holes).
// ---------------------------------------------------------------------------
export async function renderPPRShell(
  factory: () => Node | Promise<Node>,
  ctx?: Parameters<typeof renderToString>[1],
): Promise<string> {
  _resetDynamicIds();
  // The render takes the mode as it starts; clearing it straight after keeps a
  // render that starts while this one awaits from being taken for a shell.
  _setPPRShellMode(true);
  let rendering: Promise<string>;
  try {
    rendering = renderToString(factory, ctx);
  } finally {
    _setPPRShellMode(false);
  }
  return await rendering;
}

// ---------------------------------------------------------------------------
// renderPPRHoles — render just the dynamic hole content.
// Dynamic components emit <!--dynamic-hole:id-->html<!--/dynamic-hole:id-->
// markers in the output; we parse those and return the Map.
// ---------------------------------------------------------------------------
export async function renderPPRHoles(
  factory: () => Node | Promise<Node>,
  ctx?: Parameters<typeof renderToString>[1],
): Promise<Map<string, string>> {
  return (await _renderPPRHolesAndState(factory, ctx)).holes;
}

/**
 * renderPPRHoles, plus the holes render's hydration state. Holes hydrate without the
 * shell's state, so per-request values they need (a flow's run, PRD-150) ship apart.
 * Internal.
 */
export async function _renderPPRHolesAndState(
  factory: () => Node | Promise<Node>,
  ctx?: Parameters<typeof renderToString>[1],
): Promise<{ holes: Map<string, string>; state: Record<string, unknown> }> {
  _resetDynamicIds();
  _setPPRHolesCaptureMode(true);
  let rendering: Promise<string>;
  try {
    rendering = renderToString(factory, ctx);
  } finally {
    _setPPRHolesCaptureMode(false);
  }
  const fullHtml = await rendering;

  // Extract <!--dynamic-hole:id-->...<!--/dynamic-hole:id--> sections.
  const holes = new Map<string, string>();
  const pattern = /<!--dynamic-hole:(\w+)-->([\s\S]*?)<!--\/dynamic-hole:\1-->/g;
  let match: RegExpExecArray | null = pattern.exec(fullHtml);
  while (match !== null) {
    holes.set(match[1], match[2]);
    match = pattern.exec(fullHtml);
  }
  const stateJson = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(
    fullHtml,
  )?.[1];
  const state = !stateJson ? {} : (JSON.parse(stateJson) as Record<string, unknown>);
  return { holes, state };
}

// ---------------------------------------------------------------------------
// patchDynamicHoles — replace each [data-dynamic-id] element's inner HTML
// with the corresponding rendered hole content, then tells a hydrated page
// the holes are in, so it hydrates them.
// ---------------------------------------------------------------------------
export function patchDynamicHoles(root: Element, holes: Map<string, string>): void {
  // A hole marker inside innerHTML content is the app's markup, not a hole.
  for (const el of _queryAllOutsideTrustedHtml(root, "[data-dynamic-id]")) {
    const id = el.getAttribute("data-dynamic-id");
    if (!id) continue;
    const html = holes.get(id);
    if (html !== undefined) {
      (el as HTMLElement).innerHTML = html;
      el.setAttribute(DYNAMIC_READY_ATTRIBUTE, "");
    }
  }
  root.ownerDocument.dispatchEvent(new Event(DYNAMIC_PATCHED_EVENT));
}
