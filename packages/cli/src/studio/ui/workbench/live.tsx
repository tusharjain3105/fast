// PRD-85 task 4: the Live view around the App area's frame. The tree of the shown route's
// layouts, page and component instances (left), what is selected (right), the last 10 seconds
// of the app tab on lanes (bottom), and the frame's modes. Selecting in the tree outlines the
// node in the app; selecting in the app (X-ray click or Alt-click) selects its tree row.

import { compute } from "@fast/core";

import { ago, copyText, ms, postJson, selectedTraceId, view } from "../shared";
import { contextFor, type FrameMode } from "./frame-message";
import {
  callLabel,
  flattenTree,
  type InspectorModel,
  inspectorModel,
  type LaneLayout,
  laneLayout,
  LANES,
  type LiveRow,
  routeFileLabel,
} from "./live-model";
import {
  clearSelection,
  connectedTabs,
  frameActions,
  frameTree,
  highlightInFrame,
  liveMode,
  liveTree,
  now,
  pageFileFor,
  selectedAction,
  selectedKey,
  selectedNode,
  selectNode,
  setLiveMode,
  traceMap,
} from "./live-state";
import { appPath, areaHref, pendingContext, picked, type PickedElement } from "./state";

// ---------------------------------------------------------------------------
// Modes and the connected tab count
// ---------------------------------------------------------------------------

const MODES: { id: FrameMode; label: string }[] = [
  { id: "xray", label: "X-ray" },
  { id: "boundaries", label: "Boundaries" },
  { id: "off", label: "Off" },
];

export function ModeSwitch(): Node {
  return (
    <div className="wb-live-modes" role="group" aria-label="Live view mode">
      {MODES.map(
        (mode) =>
          (
            <button
              type="button"
              aria-pressed={compute(() => (Object.is(liveMode.value, mode.id) ? "true" : "false"))}
              onClick={() => setLiveMode(mode.id)}
            >
              {mode.label}
            </button>
          ) as Node,
      )}
    </div>
  ) as Node;
}

export function BoundaryLegend(): Node {
  return view(
    () => liveMode.value,
    (mode) => {
      if (mode !== "boundaries") return null;
      return (
        <p className="wb-live-legend">
          <span className="wb-live-key" data-boundary="server" /> server only, ships no JS
          <span className="wb-live-key" data-boundary="hydrated" /> hydrated
        </p>
      ) as Node;
    },
  ) as unknown as Node;
}

export function TabCount(): Node {
  return (
    <a
      className="wb-tabs-chip"
      href={areaHref("app")}
      aria-label={compute(() => `Connected app tabs: ${connectedTabs.value}`)}
    >
      <span className="wb-live-dot" data-on={compute(() => String(connectedTabs.value > 0))} />
      {compute(() => `${connectedTabs.value} app ${connectedTabs.value === 1 ? "tab" : "tabs"}`)}
    </a>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Live tree
// ---------------------------------------------------------------------------

function rowMeta(row: LiveRow): string {
  if (row.kind !== "component") return `${row.kind} · ${routeFileLabel(row.file)}`;
  const parts: string[] = [];
  if (row.roots > 1) parts.push(`×${row.roots}`);
  parts.push(`ran ${row.runs}×`);
  if (row.signals.length > 0) parts.push(`${row.signals.length} sig`);
  return parts.join(" · ");
}

export function LiveTree(): Node {
  return (
    <aside className="wb-live-tree" aria-label="Live tree">
      <div className="wb-live-head">
        <h2>Live tree</h2>
        <span className="mono">{compute(() => frameTree.value?.path ?? appPath.value)}</span>
      </div>
      {view(
        () => [flattenTree(liveTree.value), selectedNode.value?.key ?? null] as const,
        ([rows, selected]) => {
          if (rows.length === 0) {
            return (
              <p className="wb-live-empty">
                Waiting for the page. Components appear here once the app has loaded in dev.
              </p>
            ) as Node;
          }
          return (
            <ul className="wb-live-rows" role="tree" aria-label="Components on this route">
              {rows.map(
                (row) =>
                  (
                    <li role="none">
                      <button
                        type="button"
                        role="treeitem"
                        className="wb-live-row"
                        data-kind={row.kind}
                        data-boundary={row.boundary ?? "none"}
                        aria-selected={Object.is(row.key, selected) ? "true" : "false"}
                        aria-level={row.depth + 1}
                        style={`padding-left: ${8 + row.depth * 14}px`}
                        title={row.src ?? row.file ?? ""}
                        onClick={() => selectNode(row)}
                        onMouseEnter={() => highlightInFrame(row.component)}
                        onMouseLeave={() => highlightInFrame(null)}
                        onFocus={() => highlightInFrame(row.component)}
                        onBlur={() => highlightInFrame(null)}
                      >
                        <span className="wb-live-name">{row.name}</span>
                        <span className="wb-live-meta">{rowMeta(row)}</span>
                      </button>
                    </li>
                  ) as Node,
              )}
            </ul>
          ) as Node;
        },
      )}
    </aside>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Inspecting
// ---------------------------------------------------------------------------

let openNote: HTMLElement | null = null;

async function openInEditor(src: string): Promise<void> {
  const match = /^(.*?):(\d+)(?::\d+)?$/.exec(src);
  const file = match?.[1] ?? src;
  const line = Number(match?.[2] ?? 1);
  const say = (text: string): void => {
    if (openNote !== null) openNote.textContent = text;
  };
  try {
    const answer = await postJson<{ opened?: boolean; reason?: string; error?: string }>(
      "/api/open",
      { file, line },
    );
    if (answer.opened === true) say(`Opened ${file}:${line} in your editor.`);
    else if (answer.reason === "no-editor") {
      const copied = await copyText(`${file}:${line}`);
      say(
        `No editor set ($FAST_EDITOR or $EDITOR).${copied ? ` Copied ${file}:${line}.` : ` ${file}:${line}`}`,
      );
    } else say(answer.error ?? "Could not open it.");
  } catch {
    say("Could not reach the dev server.");
  }
}

function askAbout(element: PickedElement, text: string): void {
  const label = element.component?.slice(element.component.lastIndexOf("#") + 1) ?? element.tag;
  pendingContext.value = { label: `<${label.slice(0, 40)}>`, text };
  document.getElementById("ask-bar")?.focus();
}

function closeInspector(): void {
  picked.value = null;
  clearSelection();
}

function Picked({ element }: { element: PickedElement }): Node {
  const file = pageFileFor(element.path);
  const context = contextFor({ ...element, classes: [...element.classes] }, element.path, file);
  return (
    <section className="wb-live-section" aria-label="Picked element">
      <h3>{`<${element.tag}>`}</h3>
      <p className="mono wb-live-src">{element.src ?? "no dev tag on this element"}</p>
      <p className="mono wb-live-small">{element.selector}</p>
      {element.text === ""
        ? ""
        : ((<p className="wb-live-small">{`"${element.text}"`}</p>) as Node)}
      <p className="wb-gap">Ask Claude about this adds exactly this to your next message:</p>
      <pre className="wb-context-preview">{context}</pre>
      <div className="wb-row">
        <button type="button" className="wb-btn" onClick={() => askAbout(element, context)}>
          Ask Claude about this
        </button>
      </div>
    </section>
  ) as Node;
}

function NodeDetails({ model, at }: { model: InspectorModel; at: number }): Node {
  openNote = (<p className="wb-live-small" role="status" />) as HTMLElement;
  return (
    <div className="wb-live-details">
      <p className="wb-live-summary">{model.summary}</p>
      <section className="wb-live-section" aria-label="Depends on">
        <h3>Depends on</h3>
        {model.depends.length === 0
          ? ((<p className="wb-live-small">No signals.</p>) as Node)
          : ((
              <table className="wb-live-signals">
                <thead>
                  <tr>
                    <th scope="col">signal</th>
                    <th scope="col">kind</th>
                    <th scope="col">value</th>
                  </tr>
                </thead>
                <tbody>
                  {model.depends.map(
                    (signal) =>
                      (
                        <tr>
                          <td className="mono">{signal.name}</td>
                          <td>{signal.kind}</td>
                          <td className="mono">{signal.value}</td>
                        </tr>
                      ) as Node,
                  )}
                </tbody>
              </table>
            ) as Node)}
      </section>
      <section className="wb-live-section" aria-label="Data path">
        <h3>Data path</h3>
        <ol className="wb-live-path">
          {model.dataPath.map(
            (step) =>
              (
                <li data-side={step.side}>
                  <span className="wb-live-side">{step.side}</span>
                  <span className="mono">{step.label}</span>
                </li>
              ) as Node,
          )}
        </ol>
      </section>
      <dl className="wb-live-facts">
        <dt>Last patch</dt>
        <dd>
          {model.lastPatch === null
            ? "none yet"
            : `${model.lastPatch.label}, ${ago(model.lastPatch.at, at)}`}
        </dd>
        <dt>Bound DOM nodes</dt>
        <dd>{String(model.bound)}</dd>
      </dl>
      {model.src === null
        ? ""
        : ((
            <div className="wb-row">
              <button
                type="button"
                className="wb-btn"
                onClick={() => void openInEditor(model.src as string)}
              >
                Open in editor
              </button>
            </div>
          ) as Node)}
      {openNote}
    </div>
  ) as Node;
}

export function LiveInspector(): Node {
  return (
    <aside className="wb-live-inspect" aria-label="Inspecting">
      {view(
        () => [selectedNode.value, picked.value, frameActions.value, traceMap.value] as const,
        ([node, element, actions, traces]) => {
          if (node === null && element === null) {
            return (
              <div className="wb-live-empty">
                <h2>Inspecting</h2>
                <p>
                  Pick a component in the tree, or Alt-click in the app (a plain click in X-ray).
                </p>
              </div>
            ) as Node;
          }
          const model = node === null ? null : inspectorModel(node, actions, traces);
          return (
            <div className="wb-live-card">
              <div className="wb-live-head">
                <span className="wb-live-eyebrow">Inspecting</span>
                <button
                  type="button"
                  className="wb-icon-btn"
                  aria-label="Close"
                  onClick={closeInspector}
                >
                  ×
                </button>
              </div>
              {model === null
                ? ""
                : ((
                    <div>
                      <h2 className="wb-live-title">{model.name}</h2>
                      <p className="mono wb-live-src">{model.src ?? ""}</p>
                    </div>
                  ) as Node)}
              {model === null ? "" : NodeDetails({ model, at: Date.now() })}
              {element === null ? "" : Picked({ element })}
            </div>
          ) as Node;
        },
      )}
    </aside>
  ) as Node;
}

// ---------------------------------------------------------------------------
// The last 10 seconds
// ---------------------------------------------------------------------------

const LANE_HEIGHT = 26;

function openTraceInInspect(id: string): void {
  selectedTraceId.value = id;
  location.hash = areaHref("inspect");
}

function linkPaths(layout: LaneLayout): Node[] {
  const byId = new Map(layout.events.map((event) => [event.id, event]));
  return layout.links.flatMap((link) => {
    const a = byId.get(link.from);
    const b = byId.get(link.to);
    if (a === undefined || b === undefined) return [];
    const y = (lane: string): number =>
      LANES.indexOf(lane as never) * LANE_HEIGHT + LANE_HEIGHT / 2;
    const d = `M ${a.x * 1000} ${y(a.lane)} L ${b.x * 1000} ${y(b.lane)}`;
    return [(<path d={d} data-action={String(a.action)} />) as Node];
  });
}

function ActionLine({ id }: { id: number }): Node {
  const action = frameActions.value.find((a) => a.id === id);
  if (action === undefined) return (<p className="wb-live-small" />) as Node;
  const traces = traceMap.value;
  const calls = action.calls.map(
    (call) =>
      `${callLabel(call, traces)} ${call.status ?? "pending"}${call.ms === null ? "" : ` ${ms(call.ms)}`}`,
  );
  const parts = [`${action.event.type} ${action.event.tag}`, ...calls];
  if (action.patches.count > 0) {
    parts.push(`${action.patches.count} ${action.patches.count === 1 ? "patch" : "patches"}`);
  }
  const trace = action.calls.find((call) => call.trace !== null)?.trace ?? null;
  return (
    <div className="wb-live-action" role="status">
      <span className="mono">{parts.join(" → ")}</span>
      {action.event.src === null
        ? ""
        : ((<span className="mono wb-live-small">{action.event.src}</span>) as Node)}
      {trace === null
        ? ((<span className="wb-live-small">No server call, so no trace.</span>) as Node)
        : ((
            <button type="button" className="wb-btn" onClick={() => openTraceInInspect(trace)}>
              Open trace in Inspect
            </button>
          ) as Node)}
    </div>
  ) as Node;
}

function pickEvent(action: number, component: string | null): void {
  selectedAction.value = action;
  if (component !== null) selectedKey.value = component;
}

export function LiveStrip(): Node {
  return (
    <section className="wb-live-strip" aria-label="Last 10 seconds">
      <div className="wb-live-head">
        <h2>Last 10 seconds</h2>
        <span className="wb-live-small">input, signals, DOM, server, database</span>
      </div>
      {view(
        () =>
          [
            laneLayout(frameActions.value, traceMap.value, now.value),
            selectedAction.value,
          ] as const,
        ([layout, selected]) => {
          const components = new Map(frameActions.value.map((a) => [a.id, a.event.component]));
          return (
            <div className="wb-live-lanes-wrap">
              <div className="wb-live-lanes" style={`--lanes: ${LANES.length}`}>
                <div className="wb-live-lane-names" aria-hidden="true">
                  {LANES.map((lane) => (<span>{lane}</span>) as Node)}
                </div>
                <div className="wb-live-track">
                  {LANES.map((lane) => (<div className="wb-live-lane" data-lane={lane} />) as Node)}
                  <svg
                    className="wb-live-links"
                    viewBox={`0 0 1000 ${LANES.length * LANE_HEIGHT}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    {linkPaths(layout)}
                  </svg>
                  {layout.events.map(
                    (event) =>
                      (
                        <button
                          type="button"
                          className="wb-live-event"
                          data-lane={event.lane}
                          data-span={event.w > 0.004 ? "bar" : "dot"}
                          aria-pressed={event.action === selected ? "true" : "false"}
                          aria-label={`${event.lane}: ${event.label}`}
                          title={`${event.lane}: ${event.label}`}
                          style={`left: ${(event.x * 100).toFixed(3)}%; top: ${LANES.indexOf(event.lane) * LANE_HEIGHT + 4}px; ${event.w > 0.004 ? `width: ${(event.w * 100).toFixed(3)}%;` : ""}`}
                          onClick={() =>
                            pickEvent(event.action, components.get(event.action) ?? null)
                          }
                        />
                      ) as Node,
                  )}
                </div>
              </div>
              {layout.events.length === 0
                ? ((
                    <p className="wb-live-small">
                      Nothing in the last 10 seconds. Use the app and what each click does shows
                      here.
                    </p>
                  ) as Node)
                : ""}
              {selected === null ? "" : ActionLine({ id: selected })}
            </div>
          ) as Node;
        },
      )}
    </section>
  ) as Node;
}
